#!/usr/bin/env bash
# /usr/local/sbin/lab-cache-reclaim.sh
#
# Safely reclaim ownership and group rwX permissions of files inside allowlisted
# shared writable cache directories to a quota-exempt service user (`labcache`).
#
# Why this exists:
# 1. On ext4 with usrquota, files downloaded by User A into a shared cache are billed
#    against User A's personal disk quota unless ownership is transferred to `labcache`.
# 2. Multi-user caches (HF `.locks`, uv/pip/conda caches) hit PermissionError when
#    restrictive umasks strip group write bits or ACL masks.
#
# Security guarantees:
# - Strictly bounded to a hardcoded allowlist of writable cache subdirectories.
# - Verifies canonical paths (`realpath`) and never crosses filesystem boundaries (`-xdev`).
# - NEVER follows symlinks (`find -P`, `! -type l`, `chown -h`).
# - Never touches read-only public pools (`models`, `public_data`, `containers`) or user homes.

set -euo pipefail

LAB_CACHE_USER="${LAB_CACHE_USER:-labcache}"
LAB_CACHE_GROUP="${LAB_CACHE_GROUP:-labusers}"
LAB_SHARED_ROOT="${LAB_SHARED_ROOT:-/mnt/storage/datasets}"
LOCK_FILE="${LAB_RECLAIM_LOCK_FILE:-/run/lock/lab-cache-reclaim.lock}"

DRY_RUN=0

# Hardcoded allowlist of shared WRITABLE cache subdirectories ONLY.
readonly ALLOWED_CACHE_SUBDIRS=(
  "hf_cache"
  "modelscope_cache"
  "uv_cache"
  "pip_cache"
  "conda_pkgs"
  "torch_cache"
)

usage() {
  cat <<'EOF'
Usage: lab-cache-reclaim.sh [--dry-run]

Environment overrides:
  LAB_CACHE_USER    Quota-exempt owner account (default: labcache)
  LAB_CACHE_GROUP   Shared lab users group (default: labusers)
  LAB_SHARED_ROOT   Shared datasets root directory (default: /mnt/storage/datasets)
EOF
}

log() {
  printf '[%s] [lab-cache-reclaim] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

die() {
  log "ERROR: $*" >&2
  exit 1
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "Unknown argument: $1"
      ;;
  esac
done

if [ "$DRY_RUN" -eq 0 ] && [ "${EUID:-$(id -u)}" -ne 0 ]; then
  die "Must run as root (or pass --dry-run to inspect)."
fi

if ! id -u "$LAB_CACHE_USER" >/dev/null 2>&1; then
  die "Cache owner user '${LAB_CACHE_USER}' does not exist."
fi

if ! getent group "$LAB_CACHE_GROUP" >/dev/null 2>&1; then
  die "Cache group '${LAB_CACHE_GROUP}' does not exist."
fi

if [ ! -d "$LAB_SHARED_ROOT" ] || [ -L "$LAB_SHARED_ROOT" ]; then
  die "LAB_SHARED_ROOT '${LAB_SHARED_ROOT}' must be an existing non-symlink directory."
fi

CANONICAL_ROOT="$(realpath -e "$LAB_SHARED_ROOT")"
if [ "$CANONICAL_ROOT" = "/" ] || [ -z "$CANONICAL_ROOT" ]; then
  die "Refusing to operate on root filesystem."
fi

# Prevent overlapping timer runs
if [ "$DRY_RUN" -eq 0 ] && command -v flock >/dev/null 2>&1; then
  mkdir -p "$(dirname "$LOCK_FILE")"
  exec 9>"$LOCK_FILE"
  if ! flock -n 9; then
    log "Another reclaim instance is already running; skipping."
    exit 0
  fi
fi

HAS_SETFACL=0
if command -v setfacl >/dev/null 2>&1; then
  HAS_SETFACL=1
fi

total_reclaimed_owner=0
total_fixed_dirs=0
total_fixed_files=0

reclaim_subdir() {
  local subdir="$1"
  local target="${CANONICAL_ROOT}/${subdir}"

  if [ ! -e "$target" ]; then
    log "Skipping missing cache directory: ${target}"
    return 0
  fi

  if [ -L "$target" ] || [ ! -d "$target" ]; then
    log "WARNING: Skipping non-directory or symlink target: ${target}" >&2
    return 0
  fi

  local canonical_target
  canonical_target="$(realpath -e "$target")"
  case "$canonical_target" in
    "${CANONICAL_ROOT}/${subdir}")
      ;;
    *)
      die "Path escape detected for '${target}' -> '${canonical_target}'"
      ;;
  esac

  local owner_count dir_count file_count
  owner_count="$(find -P "$canonical_target" -xdev ! -type l \( ! -user "$LAB_CACHE_USER" -o ! -group "$LAB_CACHE_GROUP" \) -printf '.' | wc -c | tr -d ' ')"
  dir_count="$(find -P "$canonical_target" -xdev -type d ! -perm -2070 -printf '.' | wc -c | tr -d ' ')"
  file_count="$(find -P "$canonical_target" -xdev -type f ! -perm -0060 -printf '.' | wc -c | tr -d ' ')"

  total_reclaimed_owner=$((total_reclaimed_owner + owner_count))
  total_fixed_dirs=$((total_fixed_dirs + dir_count))
  total_fixed_files=$((total_fixed_files + file_count))

  if [ "$DRY_RUN" -eq 1 ]; then
    log "[DRY-RUN] ${canonical_target}: owner_fix=${owner_count}, dir_mode_fix=${dir_count}, file_mode_fix=${file_count}"
    return 0
  fi

  # 1. Reclaim ownership (never following symlinks, staying on same filesystem)
  if [ "$owner_count" -gt 0 ]; then
    find -P "$canonical_target" -xdev ! -type l \
      \( ! -user "$LAB_CACHE_USER" -o ! -group "$LAB_CACHE_GROUP" \) \
      -exec chown -h "${LAB_CACHE_USER}:${LAB_CACHE_GROUP}" {} +
  fi

  # 2. Ensure directories have setgid + group rwx (2775 / g+rwXs)
  if [ "$dir_count" -gt 0 ]; then
    find -P "$canonical_target" -xdev -type d ! -perm -2070 \
      -exec chmod g+rwXs {} +
  fi

  # 3. Ensure regular files have group rw (never adding unwanted +x on data files)
  if [ "$file_count" -gt 0 ]; then
    find -P "$canonical_target" -xdev -type f ! -perm -0060 \
      -exec chmod g+rw {} +
  fi

  # 4. Repair POSIX ACLs & default ACLs on directories that needed fixing
  if [ "$HAS_SETFACL" -eq 1 ] && { [ "$owner_count" -gt 0 ] || [ "$dir_count" -gt 0 ]; }; then
    setfacl -m "g:${LAB_CACHE_GROUP}:rwX,d:g:${LAB_CACHE_GROUP}:rwX,m::rwX,d:m::rwX" "$canonical_target" || true
    find -P "$canonical_target" -xdev -type d \
      -exec setfacl -m "g:${LAB_CACHE_GROUP}:rwX,d:g:${LAB_CACHE_GROUP}:rwX,m::rwX,d:m::rwX" {} + || true
  fi

  log "Reclaimed ${canonical_target}: owner_fix=${owner_count}, dir_mode_fix=${dir_count}, file_mode_fix=${file_count}"
}

for subdir in "${ALLOWED_CACHE_SUBDIRS[@]}"; do
  reclaim_subdir "$subdir"
done

log "Completed (dry_run=${DRY_RUN}): total_owner_fix=${total_reclaimed_owner}, total_dir_mode_fix=${total_fixed_dirs}, total_file_mode_fix=${total_fixed_files}"

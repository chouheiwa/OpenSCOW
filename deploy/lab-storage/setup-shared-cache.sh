#!/usr/bin/env bash
# deploy/lab-storage/setup-shared-cache.sh
#
# Idempotent host bootstrap script for multi-user GPU cluster shared cache & space-reuse governance:
#   1. Creates quota-exempt system user `labcache` and ensures shared group exists.
#   2. Exempts `labcache` from ext4 usrquota if `setquota` is available.
#   3. Creates writable shared caches with setgid (2775) + POSIX default ACLs.
#   4. Creates read-only public model/dataset/Apptainer container pools (2755).
#   5. Prepares `/data/scratch` (1777) + systemd-tmpfiles retention rule (default 7 days).
#   6. Installs `/etc/profile.d/lab-env.sh`, `/usr/local/sbin/lab-cache-reclaim.sh`,
#      and enables hourly `lab-cache-reclaim.timer`.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

LAB_CACHE_USER="${LAB_CACHE_USER:-labcache}"
LAB_CACHE_GROUP="${LAB_CACHE_GROUP:-labusers}"
LAB_STORAGE_MOUNT="${LAB_STORAGE_MOUNT:-/mnt/storage}"
LAB_SHARED_ROOT="${LAB_SHARED_ROOT:-${LAB_STORAGE_MOUNT}/datasets}"
LAB_SCRATCH_ROOT="${LAB_SCRATCH_ROOT:-/data/scratch}"
SCRATCH_RETENTION_DAYS="${SCRATCH_RETENTION_DAYS:-7}"

DRY_RUN=0
SKIP_SYSTEMD=0
SKIP_SCRATCH=0

readonly WRITABLE_CACHES=(
  "hf_cache"
  "modelscope_cache"
  "uv_cache"
  "pip_cache"
  "conda_pkgs"
  "torch_cache"
)

readonly READONLY_POOLS=(
  "models"
  "public_data"
  "containers"
)

usage() {
  cat <<'EOF'
Usage: sudo ./setup-shared-cache.sh [options]

Options:
  --user <name>           Quota-exempt system user (default: labcache)
  --group <name>          Shared lab users group (default: labusers)
  --storage-mount <path>  Shared storage mount point (default: /mnt/storage)
  --shared-root <path>    Shared datasets root (default: <storage-mount>/datasets)
  --scratch-root <path>   Local scratch root (default: /data/scratch)
  --retention-days <N>    Scratch auto-clean retention days (default: 7)
  --skip-scratch          Do not configure /data/scratch or tmpfiles.d rule
  --skip-systemd          Install unit files without calling systemctl
  --dry-run               Print planned operations without modifying the host
  -h, --help              Show this help
EOF
}

log() {
  printf '[%s] [setup-shared-cache] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

die() {
  log "ERROR: $*" >&2
  exit 1
}

run() {
  if [ "$DRY_RUN" -eq 1 ]; then
    log "[DRY-RUN] $*"
  else
    "$@"
  fi
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --user)
      LAB_CACHE_USER="$2"
      shift 2
      ;;
    --group)
      LAB_CACHE_GROUP="$2"
      shift 2
      ;;
    --storage-mount)
      LAB_STORAGE_MOUNT="$2"
      LAB_SHARED_ROOT="${LAB_STORAGE_MOUNT}/datasets"
      shift 2
      ;;
    --shared-root)
      LAB_SHARED_ROOT="$2"
      shift 2
      ;;
    --scratch-root)
      LAB_SCRATCH_ROOT="$2"
      shift 2
      ;;
    --retention-days)
      SCRATCH_RETENTION_DAYS="$2"
      shift 2
      ;;
    --skip-scratch)
      SKIP_SCRATCH=1
      shift
      ;;
    --skip-systemd)
      SKIP_SYSTEMD=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "Unknown option: $1"
      ;;
  esac
done

case "$SCRATCH_RETENTION_DAYS" in
  ''|*[!0-9]*|0)
    die "--retention-days must be a positive integer, got '${SCRATCH_RETENTION_DAYS}'."
    ;;
esac

if [ "$DRY_RUN" -eq 0 ] && [ "${EUID:-$(id -u)}" -ne 0 ]; then
  die "This script must be run as root (use sudo or pass --dry-run)."
fi

# Verify companion files exist
for required_file in \
  "${SCRIPT_DIR}/lab-env.sh" \
  "${SCRIPT_DIR}/lab-cache-reclaim.sh" \
  "${SCRIPT_DIR}/lab-cache-reclaim.service" \
  "${SCRIPT_DIR}/lab-cache-reclaim.timer"; do
  [ -f "$required_file" ] || die "Missing companion file: ${required_file}"
done

# 1. Ensure shared group and quota-exempt system user exist
if getent group "$LAB_CACHE_GROUP" >/dev/null 2>&1; then
  log "Group '${LAB_CACHE_GROUP}' already exists."
else
  log "Creating group '${LAB_CACHE_GROUP}'..."
  run groupadd --system "$LAB_CACHE_GROUP"
fi

if id -u "$LAB_CACHE_USER" >/dev/null 2>&1; then
  log "System user '${LAB_CACHE_USER}' already exists."
else
  log "Creating quota-exempt system user '${LAB_CACHE_USER}'..."
  run useradd \
    --system \
    --no-create-home \
    --gid "$LAB_CACHE_GROUP" \
    --shell /usr/sbin/nologin \
    --comment "Shared lab cache quota-exempt owner" \
    "$LAB_CACHE_USER"
fi

# 2. Explicitly exempt labcache from usrquota on storage mount if setquota is present
if command -v setquota >/dev/null 2>&1 && [ -d "$LAB_STORAGE_MOUNT" ]; then
  log "Ensuring '${LAB_CACHE_USER}' has unlimited quota on ${LAB_STORAGE_MOUNT} (if usrquota enabled)..."
  if [ "$DRY_RUN" -eq 1 ]; then
    log "[DRY-RUN] setquota -u ${LAB_CACHE_USER} 0 0 0 0 ${LAB_STORAGE_MOUNT}"
  else
    setquota -u "$LAB_CACHE_USER" 0 0 0 0 "$LAB_STORAGE_MOUNT" 2>/dev/null \
      || log "Note: setquota skipped (usrquota may not be enabled on ${LAB_STORAGE_MOUNT})."
  fi
fi

# 3. Create shared root, writable caches (setgid + POSIX default ACL), and read-only pools
log "Ensuring shared datasets root: ${LAB_SHARED_ROOT}"
run mkdir -p "$LAB_SHARED_ROOT"
run chown "root:${LAB_CACHE_GROUP}" "$LAB_SHARED_ROOT"
run chmod 0755 "$LAB_SHARED_ROOT"

HAS_SETFACL=0
if command -v setfacl >/dev/null 2>&1; then
  HAS_SETFACL=1
else
  log "WARNING: 'setfacl' not found (install package 'acl' for POSIX default ACL inheritance)."
fi

for dir in "${WRITABLE_CACHES[@]}"; do
  target="${LAB_SHARED_ROOT}/${dir}"
  log "Configuring writable shared cache: ${target}"
  run mkdir -p "$target"
  run chown "${LAB_CACHE_USER}:${LAB_CACHE_GROUP}" "$target"
  run chmod 2775 "$target"
  if [ "$HAS_SETFACL" -eq 1 ]; then
    run setfacl -m "g:${LAB_CACHE_GROUP}:rwX,d:g:${LAB_CACHE_GROUP}:rwX,m::rwX,d:m::rwX" "$target"
  fi
done

for dir in "${READONLY_POOLS[@]}"; do
  target="${LAB_SHARED_ROOT}/${dir}"
  log "Configuring read-only public pool: ${target}"
  run mkdir -p "$target"
  run chown "root:${LAB_CACHE_GROUP}" "$target"
  run chmod 2755 "$target"
done

# 4. Configure local ephemeral scratch directory and tmpfiles.d auto-clean rule
if [ "$SKIP_SCRATCH" -eq 0 ]; then
  log "Configuring scratch root: ${LAB_SCRATCH_ROOT} (retention=${SCRATCH_RETENTION_DAYS}d)"
  run mkdir -p "$LAB_SCRATCH_ROOT"
  run chmod 1777 "$LAB_SCRATCH_ROOT"

  if [ "$DRY_RUN" -eq 1 ]; then
    log "[DRY-RUN] Write /etc/tmpfiles.d/lab-scratch.conf -> d ${LAB_SCRATCH_ROOT} 1777 root root ${SCRATCH_RETENTION_DAYS}d"
  else
    mkdir -p /etc/tmpfiles.d
    cat > /etc/tmpfiles.d/lab-scratch.conf <<EOF
# Auto-clean ephemeral per-user scratch files older than ${SCRATCH_RETENTION_DAYS} days
d ${LAB_SCRATCH_ROOT} 1777 root root ${SCRATCH_RETENTION_DAYS}d
EOF
    chmod 0644 /etc/tmpfiles.d/lab-scratch.conf
  fi
fi

# 5. Install /etc/profile.d/lab-env.sh
log "Installing /etc/profile.d/lab-env.sh..."
run install -m 0644 "${SCRIPT_DIR}/lab-env.sh" /etc/profile.d/lab-env.sh

# 6. Install /usr/local/sbin/lab-cache-reclaim.sh
log "Installing /usr/local/sbin/lab-cache-reclaim.sh..."
run install -m 0755 "${SCRIPT_DIR}/lab-cache-reclaim.sh" /usr/local/sbin/lab-cache-reclaim.sh

# 7. Install systemd service & hourly timer
log "Installing lab-cache-reclaim.service and lab-cache-reclaim.timer..."
if [ "$DRY_RUN" -eq 1 ]; then
  log "[DRY-RUN] Render /etc/systemd/system/lab-cache-reclaim.service (USER=${LAB_CACHE_USER}, GROUP=${LAB_CACHE_GROUP}, ROOT=${LAB_SHARED_ROOT})"
  log "[DRY-RUN] install -m 0644 ${SCRIPT_DIR}/lab-cache-reclaim.timer /etc/systemd/system/lab-cache-reclaim.timer"
else
  mkdir -p /etc/systemd/system
  sed \
    -e "s|^Environment=LAB_CACHE_USER=.*|Environment=LAB_CACHE_USER=${LAB_CACHE_USER}|" \
    -e "s|^Environment=LAB_CACHE_GROUP=.*|Environment=LAB_CACHE_GROUP=${LAB_CACHE_GROUP}|" \
    -e "s|^Environment=LAB_SHARED_ROOT=.*|Environment=LAB_SHARED_ROOT=${LAB_SHARED_ROOT}|" \
    -e "s|^ReadWritePaths=.*|ReadWritePaths=${LAB_SHARED_ROOT} /run/lock|" \
    "${SCRIPT_DIR}/lab-cache-reclaim.service" > /etc/systemd/system/lab-cache-reclaim.service
  chmod 0644 /etc/systemd/system/lab-cache-reclaim.service
  install -m 0644 "${SCRIPT_DIR}/lab-cache-reclaim.timer" /etc/systemd/system/lab-cache-reclaim.timer
fi

if [ "$SKIP_SYSTEMD" -eq 0 ] && command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  log "Reloading systemd and enabling lab-cache-reclaim.timer..."
  run systemctl daemon-reload
  run systemctl enable --now lab-cache-reclaim.timer
else
  log "Skipping systemctl activation (pass --skip-systemd or systemd not running)."
fi

log "Shared cache governance setup complete."

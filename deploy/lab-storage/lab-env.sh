#!/usr/bin/env bash
# /etc/profile.d/lab-env.sh
# Shared cache & ephemeral scratch environment configuration for multi-user GPU clusters.
#
# IMPORTANT:
# - This file is SOURCED by login shells (/etc/profile.d/). NEVER call `exit` or `set -e`.
# - Strictly scoped to UID >= 2000 so root and host/system local accounts remain untouched.

_lab_uid="$(id -u 2>/dev/null || echo 0)"
case "$_lab_uid" in
  ''|*[!0-9]*)
    _lab_uid=0
    ;;
esac

if [ "$_lab_uid" -ge 2000 ] && [ -n "${USER:-}" ]; then
  _lab_shared_root="${LAB_SHARED_ROOT:-/mnt/storage/datasets}"
  _lab_home_root="${LAB_HOME_ROOT:-/mnt/storage/home}"
  _lab_scratch_root="${LAB_SCRATCH_ROOT:-/data/scratch}"

  # 1. Shared quota-free caches on /mnt/storage/datasets/*
  if [ -d "$_lab_shared_root" ]; then
    export HF_HOME="${HF_HOME:-${_lab_shared_root}/hf_cache}"
    export HUGGINGFACE_HUB_CACHE="${HUGGINGFACE_HUB_CACHE:-${HF_HOME}/hub}"
    export MODELSCOPE_CACHE="${MODELSCOPE_CACHE:-${_lab_shared_root}/modelscope_cache}"
    export UV_CACHE_DIR="${UV_CACHE_DIR:-${_lab_shared_root}/uv_cache}"
    export UV_LINK_MODE="${UV_LINK_MODE:-hardlink}"
    export PIP_CACHE_DIR="${PIP_CACHE_DIR:-${_lab_shared_root}/pip_cache}"
    export CONDA_PKGS_DIRS="${CONDA_PKGS_DIRS:-${_lab_shared_root}/conda_pkgs}"
    export TORCH_HOME="${TORCH_HOME:-${_lab_shared_root}/torch_cache}"
  fi

  # 2. Same-filesystem Conda user environments for hardlink deduplication with CONDA_PKGS_DIRS
  if [ -d "${_lab_home_root}/${USER}" ]; then
    export CONDA_ENVS_DIRS="${CONDA_ENVS_DIRS:-${_lab_home_root}/${USER}/.conda/envs}"
  fi

  # 3. Ephemeral per-user scratch caches on /data/scratch/$USER/* (auto-cleaned)
  if [ -d "$_lab_scratch_root" ] && [ -w "$_lab_scratch_root" ]; then
    _lab_user_scratch="${_lab_scratch_root}/${USER}"
    if [ ! -d "$_lab_user_scratch" ]; then
      mkdir -p "$_lab_user_scratch" 2>/dev/null && chmod 0700 "$_lab_user_scratch" 2>/dev/null
    fi

    if [ -d "$_lab_user_scratch" ] && [ -w "$_lab_user_scratch" ]; then
      mkdir -p \
        "${_lab_user_scratch}/tmp" \
        "${_lab_user_scratch}/triton" \
        "${_lab_user_scratch}/torchinductor" \
        "${_lab_user_scratch}/wandb" \
        "${_lab_user_scratch}/apptainer" \
        "${_lab_user_scratch}/apptainer_tmp" \
        "${_lab_user_scratch}/xdg_cache" 2>/dev/null

      export TMPDIR="${TMPDIR:-${_lab_user_scratch}/tmp}"
      export TRITON_CACHE_DIR="${TRITON_CACHE_DIR:-${_lab_user_scratch}/triton}"
      export TORCHINDUCTOR_CACHE_DIR="${TORCHINDUCTOR_CACHE_DIR:-${_lab_user_scratch}/torchinductor}"
      export WANDB_CACHE_DIR="${WANDB_CACHE_DIR:-${_lab_user_scratch}/wandb}"
      export APPTAINER_CACHEDIR="${APPTAINER_CACHEDIR:-${_lab_user_scratch}/apptainer}"
      export APPTAINER_TMPDIR="${APPTAINER_TMPDIR:-${_lab_user_scratch}/apptainer_tmp}"
      export XDG_CACHE_HOME="${XDG_CACHE_HOME:-${_lab_user_scratch}/xdg_cache}"
    fi
    unset _lab_user_scratch
  fi

  unset _lab_shared_root _lab_home_root _lab_scratch_root
fi

unset _lab_uid

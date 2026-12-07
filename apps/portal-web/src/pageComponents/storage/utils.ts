/**
 * Copyright (c) 2022 Peking University and Peking University Institute for Computing and Digital Economy
 * OpenSCOW is licensed under Mulan PSL v2.
 * You can use this software according to the terms and conditions of the Mulan PSL v2.
 * You may obtain a copy of Mulan PSL v2 at:
 *          http://license.coscl.org.cn/MulanPSL2
 * THIS SOFTWARE IS PROVIDED ON AN "AS IS" BASIS, WITHOUT WARRANTIES OF ANY KIND,
 * EITHER EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO NON-INFRINGEMENT,
 * MERCHANTABILITY OR FIT FOR A PARTICULAR PURPOSE.
 * See the Mulan PSL v2 for more details.
 */

import type {
  PublicPoolStatus,
  ScratchPolicyStatus,
  SharedCacheStatus,
} from "src/pages/api/storage/getSharedStorageInfo";

const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

export function formatStorageBytes(bytes: number, decimals = 2): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  const k = 1024;
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), UNITS.length - 1);
  const val = bytes / Math.pow(k, i);
  const digits = i === 0 ? 0 : decimals;
  return `${val.toFixed(digits)} ${UNITS[i]}`;
}

export function formatBytesAsGb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 GB";
  }
  const gb = bytes / (1024 ** 3);
  if (gb >= 1024) {
    return `${(gb / 1024).toFixed(2)} TB`;
  }
  return `${gb.toFixed(gb >= 100 ? 1 : 2)} GB`;
}

export function buildCacheExportLines(cache: SharedCacheStatus): string[] {
  const lines = [`export ${cache.envVar}="${cache.path}"`];
  const extras = { ...(cache.extraEnvVars ?? {}) };

  if (cache.envVar === "UV_CACHE_DIR" && cache.linkMode && !extras.UV_LINK_MODE) {
    extras.UV_LINK_MODE = cache.linkMode;
  }

  for (const [k, v] of Object.entries(extras)) {
    lines.push(`export ${k}="${v}"`);
  }
  return lines;
}

export function buildShellEnvSnippet(
  sharedCaches: SharedCacheStatus[],
  scratch?: ScratchPolicyStatus,
): string {
  const lines: string[] = [
    "# === Shared Caches (Quota-Free) ===",
  ];

  const seenVars = new Set<string>();
  for (const cache of sharedCaches) {
    for (const line of buildCacheExportLines(cache)) {
      const varName = line.replace(/^export\s+/, "").split("=")[0];
      if (!seenVars.has(varName)) {
        seenVars.add(varName);
        lines.push(line);
      }
    }
  }

  if (seenVars.has("CONDA_PKGS_DIRS") && !seenVars.has("CONDA_ENVS_DIRS")) {
    lines.push("export CONDA_ENVS_DIRS=\"$HOME/.conda/envs\"");
  }

  const scratchBase = scratch?.path || "/data/scratch";
  const scratchNote = scratch ? `auto-cleaned after ${scratch.retentionDays}d` : "ephemeral";
  lines.push("");
  lines.push(`# === Ephemeral Local Scratch (${scratchNote}) ===`);
  lines.push(`export LAB_SCRATCH_DIR="${scratchBase}/$USER"`);
  lines.push("mkdir -p \"$LAB_SCRATCH_DIR\"/{tmp,triton,torchinductor,apptainer,wandb,xdg_cache}");
  lines.push("export TMPDIR=\"$LAB_SCRATCH_DIR/tmp\"");
  lines.push("export TRITON_CACHE_DIR=\"$LAB_SCRATCH_DIR/triton\"");
  lines.push("export TORCHINDUCTOR_CACHE_DIR=\"$LAB_SCRATCH_DIR/torchinductor\"");
  lines.push("export APPTAINER_CACHEDIR=\"$LAB_SCRATCH_DIR/apptainer\"");
  lines.push("export WANDB_CACHE_DIR=\"$LAB_SCRATCH_DIR/wandb\"");
  lines.push("export XDG_CACHE_HOME=\"$LAB_SCRATCH_DIR/xdg_cache\"");

  return lines.join("\n");
}

export function buildSlurmEnvSnippet(
  sharedCaches: SharedCacheStatus[],
  scratch?: ScratchPolicyStatus,
): string {
  const envBlock = buildShellEnvSnippet(sharedCaches, scratch);
  return [
    "#!/bin/bash",
    "#SBATCH --job-name=train-job",
    "#SBATCH --gres=gpu:1",
    "#SBATCH --cpus-per-task=8",
    "#SBATCH --mem=32G",
    "#SBATCH --time=24:00:00",
    "",
    "set -euo pipefail",
    "",
    envBlock,
    "",
    "# Run your training or inference command below:",
    "python train.py",
  ].join("\n");
}

export function buildApptainerExample(
  publicPools: PublicPoolStatus[],
  scratch?: ScratchPolicyStatus,
): string {
  const containerPool = publicPools.find((p) => p.category === "container");
  const containerDir = containerPool?.path || "/mnt/storage/datasets/containers";
  const sampleSif = containerPool?.sampleItems.find((item) => item.endsWith(".sif")) || "pytorch-cu124.sif";
  const scratchBase = scratch?.path || "/data/scratch";

  return [
    `export APPTAINER_CACHEDIR="${scratchBase}/$USER/apptainer"`,
    "mkdir -p \"$APPTAINER_CACHEDIR\"",
    "apptainer exec --nv \\",
    `  -B /mnt/storage:/mnt/storage,"${scratchBase}:/data/scratch" \\`,
    `  "${containerDir}/${sampleSif}" \\`,
    "  python -c \"import torch; print(torch.__version__, torch.cuda.is_available())\"",
  ].join("\n");
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

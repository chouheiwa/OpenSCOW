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

import { ResolvedGpuGovernanceConfig } from "@scow/config/build/gpuGovernance";
import { SharedStorageConfigSchema } from "@scow/config/build/sharedStorage";

import {
  GpuDeviceRecord,
  GpuRecommendationCandidateRecord,
  NodeTelemetryRecord,
  RejectedNodeRecord,
  UserStorageGuidanceRecord,
} from "./types";

const BYTES_PER_GIB = 1024 ** 3;

export interface RecommendGpusInput {
  nodes: NodeTelemetryRecord[];
  config: ResolvedGpuGovernanceConfig;
  sharedStorageConfig?: SharedStorageConfigSchema;
  userId: string;
  vramMb: number;
  gpuCount: number;
  mode: "slurm" | "container";
  preferredArchitecture?: string;
  minHostRamMb?: number;
  minDataDiskGb?: number;
  preferNode?: string;
  userStorageGuidance?: UserStorageGuidanceRecord;
}

export interface RecommendGpusResult {
  best?: GpuRecommendationCandidateRecord;
  candidates: GpuRecommendationCandidateRecord[];
  rejectedNodes: RejectedNodeRecord[];
  warnings: string[];
}

/**
 * Build OpenSCOW-aligned shared cache environment variables from sharedStorage + gpuGovernance config.
 */
export function buildSharedCacheEnvVars(
  sharedStorageConfig?: SharedStorageConfigSchema,
  governanceConfig?: ResolvedGpuGovernanceConfig,
  userId?: string,
): Record<string, string> {
  const dataRoot = governanceConfig?.safetyMargins.dataMountPoint ?? "/mnt/storage";
  const sharedDatasetsRoot = `${dataRoot.replace(/\/+$/, "")}/datasets`;

  const env: Record<string, string> = {};

  if (sharedStorageConfig && sharedStorageConfig.sharedCaches.length > 0) {
    for (const cache of sharedStorageConfig.sharedCaches) {
      env[cache.envVar] = cache.path;
      if (cache.envVar === "HF_HOME") {
        env.HUGGINGFACE_HUB_CACHE = `${cache.path.replace(/\/+$/, "")}/hub`;
      }
      if (cache.extraEnvVars) {
        for (const [k, v] of Object.entries(cache.extraEnvVars)) {
          env[k] = v;
        }
      }
    }
    if (!env.TORCH_HOME) {
      env.TORCH_HOME = `${sharedDatasetsRoot}/torch_cache`;
    }
  } else {
    // Sensible OpenSCOW lab-env.sh defaults aligned with deploy/lab-storage/lab-env.sh
    env.HF_HOME = `${sharedDatasetsRoot}/hf_cache`;
    env.HUGGINGFACE_HUB_CACHE = `${sharedDatasetsRoot}/hf_cache/hub`;
    env.MODELSCOPE_CACHE = `${sharedDatasetsRoot}/modelscope_cache`;
    env.TORCH_HOME = `${sharedDatasetsRoot}/torch_cache`;
    env.UV_CACHE_DIR = `${sharedDatasetsRoot}/uv_cache`;
    env.UV_LINK_MODE = "hardlink";
    env.PIP_CACHE_DIR = `${sharedDatasetsRoot}/pip_cache`;
    env.CONDA_PKGS_DIRS = `${sharedDatasetsRoot}/conda_pkgs`;
  }

  const scratchRoot = sharedStorageConfig?.scratch?.path ?? "/data/scratch";
  const userSub = userId && /^[a-zA-Z0-9._-]+$/.test(userId) ? userId : "$USER";
  env.TMPDIR = `${scratchRoot.replace(/\/+$/, "")}/${userSub}/tmp`;
  env.TRITON_CACHE_DIR = `${scratchRoot.replace(/\/+$/, "")}/${userSub}/triton`;
  env.TORCHINDUCTOR_CACHE_DIR = `${scratchRoot.replace(/\/+$/, "")}/${userSub}/torchinductor`;

  if (governanceConfig?.sharedCacheEnvOverrides) {
    for (const [k, v] of Object.entries(governanceConfig.sharedCacheEnvOverrides)) {
      env[k] = v;
    }
  }

  return env;
}

function isGpuHardForbidden(gpu: GpuDeviceRecord, userId: string): boolean {
  if (gpu.ownershipClass === "hardware_fault") {
    return true;
  }
  if (gpu.isProtected) {
    return true;
  }
  if (gpu.activeLeaseId && gpu.activeLeaseUser && gpu.activeLeaseUser !== userId) {
    return true;
  }
  return false;
}

function buildLaunchSnippet(params: {
  mode: "slurm" | "container";
  nodeName: string;
  partition: string;
  gpuCount: number;
  cudaVisibleDevices: string;
  ompNumThreads: number;
  mklNumThreads: number;
  envVars: Record<string, string>;
  dataMountPoint: string;
}): string {
  const cacheExports = Object.entries(params.envVars)
    .filter(([k]) => k !== "CUDA_VISIBLE_DEVICES")
    .map(([k, v]) => `export ${k}="${v}"`);

  if (params.mode === "slurm") {
    return [
      "#!/usr/bin/env bash",
      `#SBATCH --partition=${params.partition || "gpu"}`,
      `#SBATCH --nodelist=${params.nodeName}`,
      `#SBATCH --gres=gpu:${params.gpuCount}`,
      `#SBATCH --cpus-per-task=${Math.max(params.ompNumThreads, 4)}`,
      "# OpenSCOW Hybrid GPU Governance & Shared Cache Env",
      `# Recommended healthy GPU indices on ${params.nodeName}: ${params.cudaVisibleDevices}`,
      ...cacheExports,
      "",
      "# Replace with your training or evaluation command:",
      "python train.py",
    ].join("\n");
  }

  const dockerEnvs = Object.entries(params.envVars)
    .map(([k, v]) => `  -e ${k}="${v}" \\`);
  return [
    "docker run --rm -it \\",
    `  --gpus '"device=${params.cudaVisibleDevices}"' \\`,
    ...dockerEnvs,
    `  -v ${params.dataMountPoint}:${params.dataMountPoint} \\`,
    "  <your-image:tag> python train.py",
  ].join("\n");
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * 4-Dimensional Smart Card Recommender:
 * 1. Hardware health & policy filter (hard-exclude faulted/protected/leased-by-others; soft-avoid shadow-occupied)
 * 2. VRAM / architecture / GPU count hard requirements & fit efficiency
 * 3. Host RAM & target data-disk / root `/` / user storage quota safety margins
 * 4. Cost / utilization balance
 */
export function recommendGpus(input: RecommendGpusInput): RecommendGpusResult {
  const gpuCount = Math.max(1, Math.floor(input.gpuCount || 1));
  const requiredVramMb = Math.max(0, Math.floor(input.vramMb || 0));
  const minHostRamMb = Math.max(
    input.minHostRamMb ?? 0,
    input.config.safetyMargins.minFreeHostRamGb * 1024,
  );
  const minDataDiskGb = Math.max(
    input.minDataDiskGb ?? 0,
    input.config.safetyMargins.minFreeDataDiskGb,
  );
  const minRootDiskGb = input.config.safetyMargins.minFreeRootGb;

  const sharedEnvBase = buildSharedCacheEnvVars(
    input.sharedStorageConfig,
    input.config,
    input.userId,
  );

  const globalWarnings: string[] = [];
  if (input.userStorageGuidance?.nearOrOverQuota) {
    globalWarnings.push(
      input.userStorageGuidance.warningMessage
      || `User ${input.userId} storage quota is tight (${input.userStorageGuidance.status}). `
        + "Use OpenSCOW shared caches and Scratch instead of writing large artifacts to $HOME.",
    );
  }

  const candidates: GpuRecommendationCandidateRecord[] = [];
  const rejectedNodes: RejectedNodeRecord[] = [];

  for (const node of input.nodes) {
    if (!node.reachable) {
      rejectedNodes.push({
        nodeName: node.nodeName,
        reason: `Node unreachable: ${node.errorMessage || "SSH connection failed"}`,
      });
      continue;
    }

    if (node.gpus.length === 0) {
      rejectedNodes.push({
        nodeName: node.nodeName,
        reason: "No GPUs detected on node",
      });
      continue;
    }

    // Dimension 3 hard safety checks: root `/` and host RAM & data disk
    const rootDisk = node.disks.find((d) => d.isRoot);
    const dataDisk = node.disks.find((d) => d.isDataMount);
    const rootFreeGb = rootDisk ? rootDisk.availableBytes / BYTES_PER_GIB : -1;
    const dataFreeGb = dataDisk ? dataDisk.availableBytes / BYTES_PER_GIB : -1;

    if (rootDisk && rootFreeGb < Math.min(5, minRootDiskGb * 0.5)) {
      rejectedNodes.push({
        nodeName: node.nodeName,
        reason: `Root filesystem ${rootDisk.mountPoint} critically low (${rootFreeGb.toFixed(1)} GiB free < 5 GiB)`,
      });
      continue;
    }

    if (node.hostRamTotalMb > 0 && node.hostRamAvailableMb < minHostRamMb) {
      rejectedNodes.push({
        nodeName: node.nodeName,
        reason: `Insufficient host RAM (${Math.round(node.hostRamAvailableMb / 1024)} GiB free < `
          + `${Math.round(minHostRamMb / 1024)} GiB required)`,
      });
      continue;
    }

    if (dataDisk && dataFreeGb < minDataDiskGb) {
      rejectedNodes.push({
        nodeName: node.nodeName,
        reason: `Data disk ${dataDisk.mountPoint} free space (${dataFreeGb.toFixed(1)} GiB) `
          + `below safety margin (${minDataDiskGb} GiB)`,
      });
      continue;
    }

    // Dimension 1 & 2: filter GPUs
    const forbiddenGpuIndices: number[] = [];
    const eligibleGpus: {
      gpu: GpuDeviceRecord;
      isIdle: boolean;
      isShadowOccupied: boolean;
      isSlurmOccupied: boolean;
      effectiveFreeMb: number;
      cardRank: number;
    }[] = [];

    for (const gpu of node.gpus) {
      const hardForbidden = isGpuHardForbidden(gpu, input.userId);
      const isShadow = gpu.ownershipClass === "docker_container" || gpu.ownershipClass === "host_process";
      const isSlurm = gpu.ownershipClass === "slurm_job";
      const isIdle = gpu.ownershipClass === "idle";

      if (hardForbidden) {
        forbiddenGpuIndices.push(gpu.index);
        continue;
      }

      if (isShadow || isSlurm) {
        // Soft-avoid shadow-occupied & Slurm-occupied GPUs; list shadow cards in forbidden indices
        // unless selected as last-resort fallback.
        forbiddenGpuIndices.push(gpu.index);
      }

      if (
        input.preferredArchitecture
        && !gpu.name.toLowerCase().includes(input.preferredArchitecture.toLowerCase())
      ) {
        continue;
      }

      const effectiveFreeMb = isIdle ? gpu.memoryTotalMb : gpu.memoryFreeMb;
      if (effectiveFreeMb < requiredVramMb) {
        continue;
      }

      // Card ranking within node: strictly prefer idle -> own-lease -> lowest VRAM waste -> lowest temp/util
      const occupancyPenalty = isIdle ? 0 : (isShadow ? 1000 : 1200);
      const ownLeaseBonus = gpu.activeLeaseUser === input.userId ? -50 : 0;
      const wastePenalty = Math.min(50, Math.max(0, (effectiveFreeMb - requiredVramMb) / 4096));
      const utilPenalty = gpu.utilizationGpuPercent * 0.2 + gpu.temperatureC * 0.05;

      eligibleGpus.push({
        gpu,
        isIdle,
        isShadowOccupied: isShadow,
        isSlurmOccupied: isSlurm,
        effectiveFreeMb,
        cardRank: occupancyPenalty + ownLeaseBonus + wastePenalty + utilPenalty,
      });
    }

    // Prefer purely idle GPUs first
    const idleEligible = eligibleGpus.filter((e) => e.isIdle).sort((a, b) => a.cardRank - b.cardRank);
    let selected: typeof eligibleGpus;
    let usedSoftOccupiedFallback = false;

    if (idleEligible.length >= gpuCount) {
      selected = idleEligible.slice(0, gpuCount);
    } else if (eligibleGpus.length >= gpuCount && input.mode === "container") {
      // Container mode may soft-fallback ONLY if non-protected non-faulted GPU has enough free VRAM
      const sortedAll = [...eligibleGpus].sort((a, b) => a.cardRank - b.cardRank);
      selected = sortedAll.slice(0, gpuCount);
      usedSoftOccupiedFallback = selected.some((s) => !s.isIdle);
    } else {
      const archNote = input.preferredArchitecture ? ` matching "${input.preferredArchitecture}"` : "";
      rejectedNodes.push({
        nodeName: node.nodeName,
        reason: `Only ${idleEligible.length} healthy idle GPU(s)${archNote} with >= `
          + `${requiredVramMb} MiB free VRAM (need ${gpuCount})`,
      });
      continue;
    }

    const recommendedIndices = selected.map((s) => s.gpu.index).sort((a, b) => a - b);
    const finalForbidden = Array.from(
      new Set(forbiddenGpuIndices.filter((idx) => !recommendedIndices.includes(idx))),
    ).sort((a, b) => a - b);

    // === 4D Scoring (0-100 total) ===
    // Dim 1: Health & Policy (0-35)
    let healthPolicyScore = 35;
    if (node.hardwareFaults.length > 0) {
      healthPolicyScore -= Math.min(12, node.hardwareFaults.length * 6);
    }
    if (usedSoftOccupiedFallback) {
      healthPolicyScore -= 20;
    }
    const shadowCountOnNode = node.gpus.filter(
      (g) => g.ownershipClass === "docker_container" || g.ownershipClass === "host_process",
    ).length;
    if (shadowCountOnNode > 0) {
      healthPolicyScore -= Math.min(5, shadowCountOnNode * 1.5);
    }
    healthPolicyScore = Math.max(0, round2(healthPolicyScore));

    // Dim 2: VRAM & Architecture Fit (0-25)
    const minFreeVramMb = Math.min(...selected.map((s) => s.effectiveFreeMb));
    let vramArchScore = 20;
    if (requiredVramMb > 0) {
      const ratio = minFreeVramMb / requiredVramMb;
      // Sweet spot: 1.05x - 2.0x requested VRAM gets full fit score; huge excess gets mild packing penalty
      if (ratio >= 1.05 && ratio <= 2.0) {
        vramArchScore = 25;
      } else if (ratio < 1.05) {
        vramArchScore = 21;
      } else {
        vramArchScore = Math.max(14, 25 - (ratio - 2.0) * 2.5);
      }
    } else {
      vramArchScore = 22;
    }
    vramArchScore = round2(vramArchScore);

    // Dim 3: Host RAM, Disk & User Quota Safety Margins (0-25)
    let ramDiskQuotaScore = 25;
    if (rootDisk && rootFreeGb < minRootDiskGb) {
      ramDiskQuotaScore -= 10;
    }
    if (dataDisk && dataFreeGb < minDataDiskGb * 1.5) {
      ramDiskQuotaScore -= 4;
    }
    if (node.hostRamTotalMb > 0 && node.hostRamAvailableMb < minHostRamMb * 1.5) {
      ramDiskQuotaScore -= 4;
    }
    if (input.userStorageGuidance?.nearOrOverQuota) {
      ramDiskQuotaScore -= 5;
    }
    ramDiskQuotaScore = Math.max(0, round2(ramDiskQuotaScore));

    // Dim 4: Cost & Utilization Balance (0-15)
    const costFactor = 1 / Math.max(0.1, node.costWeight);
    const normalizedCost = Math.min(8, costFactor * 6);
    const idleRatio = node.gpus.filter((g) => g.ownershipClass === "idle").length / node.gpus.length;
    const avgTemp = selected.reduce((sum, s) => sum + s.gpu.temperatureC, 0) / selected.length;
    const thermalBonus = avgTemp > 0 ? Math.max(0, (80 - avgTemp) / 25) : 1.5;
    const preferBonus = input.preferNode && input.preferNode === node.nodeName ? 2.5 : 0;
    const costBalanceScore = Math.min(15, round2(normalizedCost + idleRatio * 4 + thermalBonus + preferBonus));

    const totalScore = round2(healthPolicyScore + vramArchScore + ramDiskQuotaScore + costBalanceScore);

    const ompNumThreads = Math.min(
      input.config.safetyMargins.maxOmpThreads,
      gpuCount * input.config.safetyMargins.defaultOmpThreadsPerGpu,
    );
    const mklNumThreads = ompNumThreads;
    const cudaVisibleDevices = recommendedIndices.join(",");

    const envVars: Record<string, string> = {
      CUDA_VISIBLE_DEVICES: cudaVisibleDevices,
      OMP_NUM_THREADS: String(ompNumThreads),
      MKL_NUM_THREADS: String(mklNumThreads),
      ...sharedEnvBase,
    };

    const warnings: string[] = [...globalWarnings];
    if (rootDisk && rootFreeGb < minRootDiskGb) {
      warnings.push(
        `Root filesystem ${rootDisk.mountPoint} on ${node.nodeName} has ${rootFreeGb.toFixed(1)} GiB free `
        + `(below ${minRootDiskGb} GiB safety margin); keep all checkpoints and caches `
        + `on ${input.config.safetyMargins.dataMountPoint}.`,
      );
    }
    if (usedSoftOccupiedFallback) {
      warnings.push(
        `No fully idle GPU set matched on ${node.nodeName}; `
        + "recommendation shares VRAM with an existing non-protected workload.",
      );
    }
    if (finalForbidden.length > 0) {
      warnings.push(
        `Avoid GPU index(es) [${finalForbidden.join(",")}] on ${node.nodeName} `
        + "(shadow-occupied, protected, leased, or faulted).",
      );
    }

    const reasons: string[] = [
      `Selected ${gpuCount} GPU(s) [${cudaVisibleDevices}] (${selected[0].gpu.name}) `
        + `with >= ${minFreeVramMb} MiB free VRAM`,
      `Host RAM available: ${Math.round(node.hostRamAvailableMb / 1024)} GiB`,
    ];
    if (dataDisk) {
      reasons.push(`Data disk ${dataDisk.mountPoint} free: ${dataFreeGb.toFixed(1)} GiB`);
    }
    if (finalForbidden.length > 0) {
      reasons.push(`Avoided forbidden/occupied GPU indices: [${finalForbidden.join(",")}]`);
    }

    const launchSnippet = buildLaunchSnippet({
      mode: input.mode,
      nodeName: node.nodeName,
      partition: node.partition,
      gpuCount,
      cudaVisibleDevices,
      ompNumThreads,
      mklNumThreads,
      envVars,
      dataMountPoint: input.config.safetyMargins.dataMountPoint,
    });

    candidates.push({
      nodeName: node.nodeName,
      host: node.host,
      partition: node.partition,
      recommendedGpuIndices: recommendedIndices,
      cudaVisibleDevices,
      forbiddenGpuIndices: finalForbidden,
      gpuModel: selected[0].gpu.name,
      minFreeVramMb,
      hostRamAvailableMb: node.hostRamAvailableMb,
      dataDiskFreeGb: dataDisk ? round2(dataFreeGb) : 0,
      rootDiskFreeGb: rootDisk ? round2(rootFreeGb) : 0,
      ompNumThreads,
      mklNumThreads,
      scoreBreakdown: {
        healthPolicyScore,
        vramArchScore,
        ramDiskQuotaScore,
        costBalanceScore,
        totalScore,
      },
      envVars,
      launchSnippet,
      warnings,
      reasons,
    });
  }

  candidates.sort((a, b) => b.scoreBreakdown.totalScore - a.scoreBreakdown.totalScore);

  return {
    best: candidates[0],
    candidates,
    rejectedNodes,
    warnings: globalWarnings,
  };
}

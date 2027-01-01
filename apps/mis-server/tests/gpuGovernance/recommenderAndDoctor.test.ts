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

import { resolveGpuGovernanceConfig } from "@scow/config/build/gpuGovernance";
import { SharedStorageConfigSchema } from "@scow/config/build/sharedStorage";
import { runGpuDoctorAudit } from "src/bl/gpuGovernance/doctor";
import { buildSharedCacheEnvVars, recommendGpus } from "src/bl/gpuGovernance/recommender";
import { GpuDeviceRecord, NodeTelemetryRecord } from "src/bl/gpuGovernance/types";

const GIB = 1024 ** 3;
const defaultConfig = resolveGpuGovernanceConfig({ enabled: true }, undefined);

function makeGpu(overrides: Partial<GpuDeviceRecord>): GpuDeviceRecord {
  return {
    index: 0,
    uuid: "GPU-0",
    name: "NVIDIA GeForce RTX 4090",
    pciBusId: "0000:17:00.0",
    memoryUsedMb: 16,
    memoryTotalMb: 24564,
    memoryFreeMb: 24548,
    utilizationGpuPercent: 0,
    utilizationMemoryPercent: 0,
    temperatureC: 35,
    powerDrawW: 25,
    powerLimitW: 450,
    ownershipClass: "idle",
    ownerUser: "",
    ownerDisplayName: "",
    slurmJobId: "",
    slurmPartition: "",
    containerName: "",
    containerImage: "",
    isProtected: false,
    idleWarning: false,
    idleHoldingMinutes: 0,
    faultReason: "",
    activeLeaseId: "",
    activeLeaseUser: "",
    processes: [],
    ...overrides,
  };
}

function makeNode(overrides: Partial<NodeTelemetryRecord>): NodeTelemetryRecord {
  return {
    nodeName: "gpu01",
    host: "10.0.0.10",
    partition: "gpu",
    costWeight: 1,
    reachable: true,
    errorMessage: "",
    collectedAt: "2027-01-01T12:00:00.000Z",
    hostRamTotalMb: 262144,
    hostRamAvailableMb: 180000,
    hostRamBelowMargin: false,
    disks: [
      {
        mountPoint: "/",
        filesystem: "/dev/nvme0n1p2",
        totalBytes: 500 * GIB,
        usedBytes: 150 * GIB,
        availableBytes: 350 * GIB,
        usePercent: 30,
        isRoot: true,
        isDataMount: false,
        belowSafetyMargin: false,
        safetyMarginGb: 20,
      },
      {
        mountPoint: "/mnt/storage",
        filesystem: "/dev/sdb1",
        totalBytes: 4000 * GIB,
        usedBytes: 1000 * GIB,
        availableBytes: 3000 * GIB,
        usePercent: 25,
        isRoot: false,
        isDataMount: true,
        belowSafetyMargin: false,
        safetyMarginGb: 50,
      },
    ],
    gpus: [],
    hardwareFaults: [],
    protectedServices: [],
    ...overrides,
  };
}

describe("4D Smart GPU Recommender", () => {
  it("avoids faulted, protected, and shadow-occupied GPUs while emitting shared-cache env vars", () => {
    const node = makeNode({
      nodeName: "gpu-lab-01",
      gpus: [
        makeGpu({ index: 0, ownershipClass: "hardware_fault", faultReason: "Xid 79" }),
        makeGpu({
          index: 1,
          ownershipClass: "docker_container",
          containerName: "/Others-Training",
          isProtected: true,
          memoryUsedMb: 20000,
          memoryFreeMb: 4564,
        }),
        makeGpu({
          index: 2,
          ownershipClass: "host_process",
          ownerUser: "charlie",
          memoryUsedMb: 8000,
          memoryFreeMb: 16564,
        }),
        makeGpu({ index: 3, ownershipClass: "idle" }),
      ],
    });

    const sharedStorage: SharedStorageConfigSchema = {
      enabled: true,
      mountPoints: ["/mnt/storage"],
      sharedCaches: [
        {
          name: "HF Cache",
          path: "/mnt/storage/datasets/hf_cache",
          envVar: "HF_HOME",
          quotaFree: true,
        },
        {
          name: "uv Cache",
          path: "/mnt/storage/datasets/uv_cache",
          envVar: "UV_CACHE_DIR",
          quotaFree: true,
          extraEnvVars: { UV_LINK_MODE: "hardlink" },
        },
      ],
      publicPools: [],
      scratch: { path: "/data/scratch", retentionDays: 7 },
    };

    const result = recommendGpus({
      nodes: [node],
      config: defaultConfig,
      sharedStorageConfig: sharedStorage,
      userId: "alice",
      vramMb: 16384,
      gpuCount: 1,
      mode: "container",
      userStorageGuidance: {
        quotaChecked: true,
        username: "alice",
        usedGb: 88,
        softGb: 100,
        hardGb: 120,
        status: "ok",
        nearOrOverQuota: true,
        warningMessage: "Alice is above 80% soft quota.",
        sharedCacheEnv: buildSharedCacheEnvVars(sharedStorage, defaultConfig, "alice"),
      },
    });

    expect(result.best).toBeDefined();
    expect(result.best!.recommendedGpuIndices).toEqual([3]);
    expect(result.best!.cudaVisibleDevices).toBe("3");
    expect(result.best!.forbiddenGpuIndices).toEqual([0, 1, 2]);
    expect(result.best!.ompNumThreads).toBe(4);
    expect(result.best!.mklNumThreads).toBe(4);
    expect(result.best!.envVars.HF_HOME).toBe("/mnt/storage/datasets/hf_cache");
    expect(result.best!.envVars.HUGGINGFACE_HUB_CACHE).toBe("/mnt/storage/datasets/hf_cache/hub");
    expect(result.best!.envVars.TORCH_HOME).toBe("/mnt/storage/datasets/torch_cache");
    expect(result.best!.envVars.UV_LINK_MODE).toBe("hardlink");
    expect(result.best!.envVars.TMPDIR).toBe("/data/scratch/alice/tmp");
    expect(result.best!.launchSnippet).toContain("--gpus '\"device=3\"'");
    expect(result.best!.warnings.some((w) => w.includes("soft quota"))).toBe(true);
  });

  it("enforces root '/' protection, host RAM, data disk, and architecture margins", () => {
    const lowRootNode = makeNode({
      nodeName: "low-root",
      disks: [
        {
          mountPoint: "/",
          filesystem: "/dev/sda1",
          totalBytes: 100 * GIB,
          usedBytes: 97 * GIB,
          availableBytes: 3 * GIB,
          usePercent: 97,
          isRoot: true,
          isDataMount: false,
          belowSafetyMargin: true,
          safetyMarginGb: 20,
        },
      ],
      gpus: [makeGpu({ index: 0 })],
    });

    const lowRamNode = makeNode({
      nodeName: "low-ram",
      hostRamAvailableMb: 8192, // < 16 GiB safety margin
      gpus: [makeGpu({ index: 0 })],
    });

    const a100Expensive = makeNode({
      nodeName: "a100-node",
      costWeight: 3.0,
      gpus: [
        makeGpu({ index: 0, name: "NVIDIA A100-SXM4-80GB", memoryTotalMb: 81920, memoryFreeMb: 81920 }),
      ],
    });

    const rtx4090Balanced = makeNode({
      nodeName: "rtx4090-node",
      costWeight: 1.0,
      gpus: [
        makeGpu({ index: 0, name: "NVIDIA GeForce RTX 4090", memoryTotalMb: 24564, memoryFreeMb: 24564 }),
      ],
    });

    const res = recommendGpus({
      nodes: [lowRootNode, lowRamNode, a100Expensive, rtx4090Balanced],
      config: defaultConfig,
      userId: "alice",
      vramMb: 16384,
      gpuCount: 1,
      mode: "slurm",
    });

    expect(res.rejectedNodes.map((r) => r.nodeName)).toEqual(expect.arrayContaining(["low-root", "low-ram"]));
    expect(res.best?.nodeName).toBe("rtx4090-node"); // Tighter fit + lower costWeight beats 80G A100 for a 16G job
    expect(res.best?.launchSnippet).toContain("#SBATCH --nodelist=rtx4090-node");

    // Requesting A100 architecture explicitly filters to a100-node
    const archRes = recommendGpus({
      nodes: [a100Expensive, rtx4090Balanced],
      config: defaultConfig,
      userId: "alice",
      vramMb: 40960,
      gpuCount: 1,
      mode: "slurm",
      preferredArchitecture: "A100",
    });
    expect(archRes.best?.nodeName).toBe("a100-node");
  });
});

describe("GPU Doctor Audit", () => {
  it("reports hardware faults, sustained idle-holding, degraded protected services, and disk margins", () => {
    const node = makeNode({
      nodeName: "gpu01",
      hostRamAvailableMb: 8192,
      hostRamBelowMargin: true,
      disks: [
        {
          mountPoint: "/",
          filesystem: "/dev/nvme0n1p2",
          totalBytes: 500 * GIB,
          usedBytes: 497 * GIB,
          availableBytes: 3 * GIB,
          usePercent: 99.4,
          isRoot: true,
          isDataMount: false,
          belowSafetyMargin: true,
          safetyMarginGb: 20,
        },
      ],
      gpus: [
        makeGpu({
          index: 0,
          ownershipClass: "hardware_fault",
          pciBusId: "0000:65:00.0",
          faultReason: "NVRM Xid 79: GPU has fallen off the bus",
        }),
        makeGpu({
          index: 1,
          ownershipClass: "host_process",
          ownerUser: "charlie",
          ownerDisplayName: "Charlie",
          memoryUsedMb: 12000,
          utilizationGpuPercent: 0,
          idleWarning: true,
          idleHoldingMinutes: 55,
        }),
      ],
      hardwareFaults: [
        {
          nodeName: "gpu01",
          pciBusId: "0000:65:00.0",
          source: "xid",
          xidCode: 79,
          severity: "critical",
          message: "NVRM Xid 79 on 0000:65:00.0: GPU has fallen off the bus",
        },
      ],
      protectedServices: [
        {
          name: "slapd",
          kind: "systemd",
          status: "degraded",
          matchedPattern: "slapd",
          detail: "failed (failed)",
        },
      ],
    });

    const audit = runGpuDoctorAudit({
      nodes: [node],
      leases: [],
      config: defaultConfig,
    });

    expect(audit.overallStatus).toBe("critical");
    expect(audit.criticalCount).toBe(3); // Xid 79 + slapd degraded + root disk < 5 GiB
    expect(audit.warningCount).toBe(2); // idle holding + host RAM below margin
    const idleFinding = audit.findings.find((f) => f.category === "idle_holding");
    expect(idleFinding?.recommendation).toContain("never auto-kills");
    expect(audit.findings.some((f) => f.category === "protected_service" && f.protectedService)).toBe(true);
  });
});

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

jest.mock("@scow/lib-ssh", () => ({
  ...jest.requireActual("@scow/lib-ssh"),
  getKeyPair: jest.fn(() => ({ privateKey: "mock-private-key", publicKey: "mock-public-key" })),
}));

import {
  collectNodeTelemetryWithRunner,
  extractDockerContainerIdFromCgroup,
  extractSlurmJobFromCgroup,
  IdleHoldingTracker,
  inferDockerOwner,
  matchProtectedPattern,
  normalizePciBusId,
  parseDiskHeadroom,
  parseDockerContainersOutput,
  parseHardwareFaults,
  parseMemInfo,
  parseNvidiaSmiComputeAppsCsv,
  parseNvidiaSmiGpuCsv,
  parseProcInfoOutput,
  parseSlurmQueueOutput,
  parseSystemdUnitsOutput,
  summarizeClusterTelemetry,
} from "src/bl/gpuGovernance/telemetry";
import { RemoteCommandRunner } from "src/bl/storageQuota";

const defaultConfig = resolveGpuGovernanceConfig({ enabled: true }, undefined);

describe("GPU telemetry parsers & shadow-aware classification", () => {
  it("parses nvidia-smi GPU metrics including [N/A] and fault lines", () => {
    const csv = [
      "0, GPU-aaaa, NVIDIA GeForce RTX 4090, 00000000:17:00.0, 128, 24564, 0, 0, 34, 21.5, 450.0",
      "1, GPU-bbbb, NVIDIA A100-SXM4-80GB, 00000000:3B:00.0, 40960, 81920, 92, 65, 68, [N/A], 400.0",
      "Unable to determine the device handle for GPU 0000:86:00.0: GPU is lost.",
    ].join("\n");

    const { gpus, globalError } = parseNvidiaSmiGpuCsv(csv);
    expect(globalError).toBeUndefined();
    expect(gpus).toHaveLength(3);
    expect(gpus[0]).toMatchObject({
      index: 0,
      uuid: "GPU-aaaa",
      pciBusId: "0000:17:00.0",
      memoryUsedMb: 128,
      memoryTotalMb: 24564,
      powerDrawW: 21.5,
      hasError: false,
    });
    expect(gpus[1]).toMatchObject({
      index: 1,
      pciBusId: "0000:3b:00.0",
      powerDrawW: 0,
      hasError: false,
    });
    expect(gpus[2]).toMatchObject({
      pciBusId: "0000:86:00.0",
      hasError: true,
    });
  });

  it("parses compute apps, /proc cgroups for Slurm/Docker/host, and Docker owner inference", () => {
    const apps = parseNvidiaSmiComputeAppsCsv([
      "GPU-1, 1001, /usr/bin/python3, 18432",
      "GPU-2, 2002, python, 20100",
      "GPU-3, 3003, jupyter-notebook, 9216",
    ].join("\n"));
    expect(apps).toHaveLength(3);
    expect(apps[0]).toEqual({ gpuUuid: "GPU-1", pid: 1001, processName: "/usr/bin/python3", usedMemoryMb: 18432 });

    expect(extractSlurmJobFromCgroup("0::/system.slice/slurmstepd.scope/job_48291/step_0/user/task_0")).toBe("48291");
    expect(extractSlurmJobFromCgroup("5:freezer:/slurm/uid_2001/job_98765/step_batch")).toBe("98765");
    expect(extractSlurmJobFromCgroup("0::/system.slice/docker-a1b2c3d4e5f60123456789abcdef.scope")).toBeUndefined();

    expect(
      extractDockerContainerIdFromCgroup("0::/system.slice/docker-a1b2c3d4e5f60123456789abcdef.scope"),
    ).toBe("a1b2c3d4e5f60123456789abcdef");
    expect(
      extractDockerContainerIdFromCgroup("11:memory:/docker/fedcba9876543210fedcba9876543210"),
    ).toBe("fedcba9876543210fedcba9876543210");

    expect(inferDockerOwner("/Others-Training", { owner: "bob" })).toBe("bob");
    expect(inferDockerOwner("/custom-box", {}, ["/mnt/storage/home/alice/work"])).toBe("alice");
    expect(inferDockerOwner("/charlie-pytorch", {})).toBe("charlie");
  });

  it("matches protected baseline patterns cleanly with or without leading slash", () => {
    const patterns = defaultConfig.protectedPatterns;
    expect(matchProtectedPattern("/Others-Training", patterns)).toBe("/Others-Training");
    expect(matchProtectedPattern("Others-Training", patterns)).toBe("/Others-Training");
    expect(matchProtectedPattern("scow-mis-server", patterns)).toBe("scow-*");
    expect(matchProtectedPattern("slurmctld", patterns)).toBe("slurm*");
    expect(matchProtectedPattern("slapd", patterns)).toBe("slapd");
    expect(matchProtectedPattern("sub2api-proxy", patterns)).toBe("sub2api*");
    expect(matchProtectedPattern("mihomo-meta", patterns)).toBe("mihomo*");
    expect(matchProtectedPattern("alice-debug-container", patterns)).toBeUndefined();
  });

  it("detects lspci rev ff and dmesg Xid 79 hardware faults", () => {
    const lspci = [
      "17:00.0 VGA compatible controller [0300]: NVIDIA Corporation AD102 [10de:2684] (rev a1)",
      "65:00.0 3D controller [0302]: NVIDIA Corporation Device [10de:2684] (rev ff)",
    ].join("\n");
    const dmesg = [
      "[Tue Jan  1 12:00:00 2027] NVRM: Xid (PCI:0000:65:00): 79, "
        + "pid='<unknown>', name=<unknown>, GPU has fallen off the bus.",
      "[Tue Jan  1 12:01:00 2027] NVRM: Xid (PCI:0000:17:00.0): 31, pid=4120, name=python, Ch 00000010, intr 00000000.",
    ].join("\n");

    const faults = parseHardwareFaults(lspci, dmesg, "gpu01");
    expect(faults).toHaveLength(3);
    expect(faults[0]).toMatchObject({
      source: "pci_rev_ff",
      pciBusId: "0000:65:00.0",
      severity: "critical",
      xidCode: 79,
    });
    expect(faults.find((f) => f.source === "xid" && f.xidCode === 79)?.severity).toBe("critical");
    expect(faults.find((f) => f.source === "xid" && f.xidCode === 31)?.severity).toBe("warning");
    expect(normalizePciBusId("00000000:3B:00.0")).toBe("0000:3b:00.0");
  });

  it("parses meminfo, df headroom, squeue, docker inspect, proc info, and systemd units", () => {
    const mem = parseMemInfo("MemTotal:       268435456 kB\nMemAvailable:   134217728 kB\n");
    expect(mem).toEqual({ totalMb: 262144, availableMb: 131072 });

    const disks = parseDiskHeadroom([
      "Filesystem 1-blocks Used Available Capacity Mounted on",
      `/dev/nvme0n1p2 ${500 * 1024 ** 3} ${485 * 1024 ** 3} ${15 * 1024 ** 3} 97% /`,
      `/dev/sdb1 ${4000 * 1024 ** 3} ${1000 * 1024 ** 3} ${3000 * 1024 ** 3} 25% /mnt/storage`,
    ].join("\n"), defaultConfig.safetyMargins);
    expect(disks).toHaveLength(2);
    expect(disks[0]).toMatchObject({ mountPoint: "/", isRoot: true, belowSafetyMargin: true });
    expect(disks[1]).toMatchObject({ mountPoint: "/mnt/storage", isDataMount: true, belowSafetyMargin: false });

    const slurm = parseSlurmQueueOutput("48291|alice|gpu|RUNNING|gpu01|gres/gpu:1\n");
    expect(slurm[0]).toMatchObject({ jobId: "48291", username: "alice", partition: "gpu" });

    const containers = parseDockerContainersOutput(JSON.stringify([
      {
        Id: "a1b2c3d4e5f60123456789abcdef0123456789abcdef0123456789abcdef0123",
        Name: "/Others-Training",
        Config: { Image: "pytorch/pytorch:2.4", Labels: { owner: "bob" } },
        State: { Status: "running", Running: true },
        Mounts: [],
      },
    ]));
    expect(containers[0]).toMatchObject({ name: "/Others-Training", inferredOwner: "bob" });

    const procMap = parseProcInfoOutput([
      "PID=1001\tUID=2001\tUSER=alice\tCMD=python train.py",
      "CGROUP_BEGIN",
      "0::/system.slice/slurmstepd.scope/job_48291/step_0",
      "CGROUP_END",
    ].join("\n"));
    expect(procMap.get(1001)?.username).toBe("alice");

    const units = parseSystemdUnitsOutput(
      "slurmctld.service loaded active running Slurm controller\n"
      + "slapd.service loaded failed failed OpenLDAP\n",
    );
    expect(units).toHaveLength(2);
    expect(units[1]).toMatchObject({ name: "slapd", activeState: "failed" });
  });

  it("collects end-to-end node telemetry with all 4 ownership classes + idle + sustained idle tracker", async () => {
    const dockerJson = JSON.stringify([
      {
        Id: "a1b2c3d4e5f60123456789abcdef0123456789abcdef0123456789abcdef0123",
        Name: "/Others-Training",
        Config: { Image: "pytorch/pytorch:2.4-cu124", Labels: { "scow.user": "bob" } },
        State: { Status: "running", Running: true },
        Mounts: [],
      },
    ]);

    const probeOutput = [
      "===SCOW_GPU_SECTION:NVIDIA_GPU===",
      "0, GPU-0, NVIDIA GeForce RTX 4090, 00000000:17:00.0, 20, 24564, 0, 0, 32, 20, 450",
      "1, GPU-1, NVIDIA GeForce RTX 4090, 00000000:3b:00.0, 18432, 24564, 95, 78, 71, 390, 450",
      "2, GPU-2, NVIDIA GeForce RTX 4090, 00000000:65:00.0, 20000, 24564, 1, 1, 45, 55, 450",
      "3, GPU-3, NVIDIA GeForce RTX 4090, 00000000:b3:00.0, 9216, 24564, 0, 0, 38, 42, 450",
      "===SCOW_GPU_SECTION:NVIDIA_APPS===",
      "GPU-1, 1001, python, 18432",
      "GPU-2, 2002, python, 20000",
      "GPU-3, 3003, jupyter-notebook, 9216",
      "===SCOW_GPU_SECTION:PROC_INFO===",
      "PID=1001\tUID=2001\tUSER=alice\tCMD=python train.py",
      "CGROUP_BEGIN",
      "0::/system.slice/slurmstepd.scope/job_48291/step_0",
      "CGROUP_END",
      "PID=2002\tUID=0\tUSER=root\tCMD=python /workspace/run.py",
      "CGROUP_BEGIN",
      "0::/system.slice/docker-a1b2c3d4e5f60123456789abcdef0123456789abcdef0123456789abcdef0123.scope",
      "CGROUP_END",
      "PID=3003\tUID=2003\tUSER=charlie\tCMD=jupyter-notebook --port=8888",
      "CGROUP_BEGIN",
      "0::/user.slice/user-2003.slice/session-1.scope",
      "CGROUP_END",
      "===SCOW_GPU_SECTION:DOCKER===",
      dockerJson,
      "===SCOW_GPU_SECTION:SLURM===",
      "48291|alice|gpu|RUNNING|gpu01|gres/gpu:1",
      "===SCOW_GPU_SECTION:MEMINFO===",
      "MemTotal:       268435456 kB",
      "MemAvailable:   180000000 kB",
      "===SCOW_GPU_SECTION:DF===",
      "Filesystem 1-blocks Used Available Capacity Mounted on",
      `/dev/nvme0n1p2 ${500 * 1024 ** 3} ${120 * 1024 ** 3} ${380 * 1024 ** 3} 24% /`,
      `/dev/sdb1 ${4000 * 1024 ** 3} ${1000 * 1024 ** 3} ${3000 * 1024 ** 3} 25% /mnt/storage`,
      "===SCOW_GPU_SECTION:LSPCI===",
      "d1:00.0 3D controller [0302]: NVIDIA Corporation Device [10de:2684] (rev ff)",
      "===SCOW_GPU_SECTION:DMESG===",
      "[Tue Jan 1 10:00:00 2027] NVRM: Xid (PCI:0000:d1:00.0): 79, GPU has fallen off the bus.",
      "===SCOW_GPU_SECTION:SYSTEMD===",
      "slurmctld.service loaded active running Slurm controller",
      "slapd.service loaded active running OpenLDAP",
    ].join("\n");

    const runner: RemoteCommandRunner = async () => ({ code: 0, stdout: probeOutput, stderr: "" });
    const tracker = new IdleHoldingTracker();
    const displayNames = new Map([["alice", "Alice Zhang"], ["bob", "Bob Li"], ["charlie", "Charlie Wang"]]);
    const t0 = 1_700_000_000_000;

    // First observation at t0: GPU 3 starts idle clock (not yet >= 30 min)
    const nodeT0 = await collectNodeTelemetryWithRunner({
      node: { name: "gpu01", host: "10.0.0.10", sshUser: "root", partition: "gpu", costWeight: 1 },
      runner,
      config: defaultConfig,
      userDisplayNames: displayNames,
      idleTracker: tracker,
      nowMs: t0,
    });

    expect(nodeT0.gpus).toHaveLength(5); // 4 from nvidia-smi + 1 synthesized rev ff fallen-off-bus GPU
    expect(nodeT0.gpus[0].ownershipClass).toBe("idle");
    expect(nodeT0.gpus[1]).toMatchObject({
      ownershipClass: "slurm_job",
      ownerUser: "alice",
      ownerDisplayName: "Alice Zhang",
      slurmJobId: "48291",
    });
    expect(nodeT0.gpus[2]).toMatchObject({
      ownershipClass: "docker_container",
      containerName: "/Others-Training",
      ownerUser: "bob",
      isProtected: true,
      idleWarning: false, // Protected container is NEVER flagged for idle holding!
    });
    expect(nodeT0.gpus[3]).toMatchObject({
      ownershipClass: "host_process",
      ownerUser: "charlie",
      idleWarning: false,
      idleHoldingMinutes: 0,
    });
    expect(nodeT0.gpus[4]).toMatchObject({
      ownershipClass: "hardware_fault",
      pciBusId: "0000:d1:00.0",
    });

    // Second observation at t0 + 35 minutes: GPU 3 triggers idleWarning, GPU 2 (protected) still does NOT
    const nodeT35 = await collectNodeTelemetryWithRunner({
      node: { name: "gpu01", host: "10.0.0.10", sshUser: "root", partition: "gpu", costWeight: 1 },
      runner,
      config: defaultConfig,
      userDisplayNames: displayNames,
      idleTracker: tracker,
      nowMs: t0 + 35 * 60_000,
    });

    expect(nodeT35.gpus[2].idleWarning).toBe(false);
    expect(nodeT35.gpus[3].idleWarning).toBe(true);
    expect(nodeT35.gpus[3].idleHoldingMinutes).toBe(35);

    const summary = summarizeClusterTelemetry([nodeT35]);
    expect(summary).toMatchObject({
      totalNodes: 1,
      reachableNodes: 1,
      totalGpus: 5,
      idleGpus: 1,
      slurmGpus: 1,
      dockerGpus: 1,
      hostGpus: 1,
      faultedGpus: 1,
      idleWarningGpus: 1,
    });
  });
});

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
import {
  GpuLeaseError,
  GpuLeaseManager,
  InMemoryGpuLeaseStore,
} from "src/bl/gpuGovernance/lease";
import { GpuDeviceRecord, GpuProcessRecord, NodeTelemetryRecord } from "src/bl/gpuGovernance/types";

const config = resolveGpuGovernanceConfig({ enabled: true }, undefined);

function makeNodeWithProcesses(
  gpuProcs: Record<number, GpuProcessRecord[]>,
  overrides?: Partial<Record<number, Partial<GpuDeviceRecord>>>,
): NodeTelemetryRecord {
  const gpus: GpuDeviceRecord[] = [0, 1, 2, 3].map((idx) => {
    const procs = gpuProcs[idx] ?? [];
    const extra = overrides?.[idx] ?? {};
    return {
      index: idx,
      uuid: `GPU-${idx}`,
      name: "NVIDIA GeForce RTX 4090",
      pciBusId: `0000:1${idx}:00.0`,
      memoryUsedMb: procs.reduce((s, p) => s + p.usedMemoryMb, 0),
      memoryTotalMb: 24564,
      memoryFreeMb: 24564 - procs.reduce((s, p) => s + p.usedMemoryMb, 0),
      utilizationGpuPercent: procs.length > 0 ? 50 : 0,
      utilizationMemoryPercent: 0,
      temperatureC: 40,
      powerDrawW: 50,
      powerLimitW: 450,
      ownershipClass: procs.length > 0 ? procs[0].ownershipClass : "idle",
      ownerUser: procs[0]?.username ?? "",
      ownerDisplayName: procs[0]?.displayName ?? "",
      slurmJobId: procs[0]?.slurmJobId ?? "",
      slurmPartition: procs[0]?.slurmPartition ?? "",
      containerName: procs[0]?.containerName ?? "",
      containerImage: procs[0]?.containerImage ?? "",
      isProtected: procs.some((p) => p.isProtected),
      idleWarning: false,
      idleHoldingMinutes: 0,
      faultReason: "",
      activeLeaseId: "",
      activeLeaseUser: "",
      processes: procs,
      ...extra,
    };
  });

  return {
    nodeName: "gpu01",
    host: "10.0.0.10",
    partition: "gpu",
    costWeight: 1,
    reachable: true,
    errorMessage: "",
    collectedAt: new Date().toISOString(),
    hostRamTotalMb: 262144,
    hostRamAvailableMb: 180000,
    hostRamBelowMargin: false,
    disks: [],
    gpus,
    hardwareFaults: [],
    protectedServices: [],
  };
}

describe("GPU Lease Lifecycle, Queue Promotion & Zero-Residue Release Gate", () => {
  it("activates free GPU, queues overlap, blocks release on residue, and promotes on clean release", async () => {
    const store = new InMemoryGpuLeaseStore();
    let nowMs = 1_700_000_000_000;
    let currentTelemetry = makeNodeWithProcesses({});

    const mgr = new GpuLeaseManager(
      store,
      config,
      async () => currentTelemetry,
      () => nowMs,
    );

    // 1. Alice requests GPU 0 -> immediately active
    const reqAlice = await mgr.requestLease({
      cluster: "hpc01",
      nodeName: "gpu01",
      gpuIndices: [0],
      requesterUserId: "alice",
      requesterName: "Alice",
      purpose: "Interactive container debugging",
      workloadMode: "container",
      durationMinutes: 120,
      yieldWilling: true,
      actorUserId: "alice",
      actorRole: "user",
    });
    expect(reqAlice.lease.status).toBe("active");
    expect(reqAlice.lease.yieldFlagPath).toBe("/tmp/YIELD_GPU_alice.flag");

    // 2. Bob requests GPU 0 (priority 0) -> queued (#1)
    nowMs += 10_000;
    const reqBob = await mgr.requestLease({
      cluster: "hpc01",
      nodeName: "gpu01",
      gpuIndices: [0],
      requesterUserId: "bob",
      requesterName: "Bob",
      purpose: "Second in line",
      workloadMode: "container",
      priority: 0,
      actorUserId: "bob",
      actorRole: "user",
    });
    expect(reqBob.lease.status).toBe("queued");
    expect(reqBob.lease.queuePosition).toBe(1);

    // 3. Carol requests GPU 0 with higher admin-granted priority (5) -> jumps ahead to queue #1
    nowMs += 10_000;
    const reqCarol = await mgr.requestLease({
      cluster: "hpc01",
      nodeName: "gpu01",
      gpuIndices: [0],
      requesterUserId: "carol",
      requesterName: "Carol",
      purpose: "Deadline submission",
      workloadMode: "exclusive",
      priority: 5,
      actorUserId: "admin",
      actorRole: "admin",
    });
    expect(reqCarol.lease.status).toBe("queued");
    expect(reqCarol.lease.queuePosition).toBe(1);

    // 4. Alice tries to release while her python process is STILL running on GPU 0 -> BLOCKED!
    currentTelemetry = makeNodeWithProcesses({
      0: [
        {
          pid: 51234,
          uid: 2001,
          username: "alice",
          displayName: "Alice",
          command: "python interactive_train.py",
          usedMemoryMb: 12288,
          ownershipClass: "docker_container",
          slurmJobId: "",
          slurmPartition: "",
          containerId: "abc123",
          containerName: "/alice-dev",
          containerImage: "pytorch:2.4",
          inferredOwner: "alice",
          isProtected: false,
          protectedPattern: "",
        },
      ],
    });

    const blockedRelease = await mgr.releaseLease({
      leaseId: reqAlice.lease.leaseId,
      actorUserId: "alice",
      actorRole: "user",
      isAdmin: false,
    });
    expect(blockedRelease.released).toBe(false);
    expect(blockedRelease.lease.status).toBe("releasing");
    expect(blockedRelease.remainingProcesses).toHaveLength(1);
    expect(blockedRelease.remainingProcesses[0].pid).toBe(51234);
    expect(blockedRelease.promotedLeaseIds).toEqual([]);

    // Non-admin cannot force-override
    await expect(
      mgr.releaseLease({
        leaseId: reqAlice.lease.leaseId,
        actorUserId: "alice",
        actorRole: "user",
        isAdmin: false,
        forceOverride: true,
        overrideReason: "want to skip",
      }),
    ).rejects.toMatchObject({ code: "PERMISSION_DENIED" });

    // 5. Alice cleanly stops her process -> 0 remaining compute PIDs -> release succeeds & promotes Carol!
    currentTelemetry = makeNodeWithProcesses({});
    const cleanRelease = await mgr.releaseLease({
      leaseId: reqAlice.lease.leaseId,
      actorUserId: "alice",
      actorRole: "user",
      isAdmin: false,
    });
    expect(cleanRelease.released).toBe(true);
    expect(cleanRelease.lease.status).toBe("released");
    expect(cleanRelease.lease.releaseResidueChecked).toBe(true);
    expect(cleanRelease.promotedLeaseIds).toEqual([reqCarol.lease.leaseId]);

    const carolNow = await store.findById(reqCarol.lease.leaseId);
    expect(carolNow?.status).toBe("active");
    expect(carolNow?.activatedAt).not.toBe("");

    // 6. Bob cancels his queued lease
    const cancelled = await mgr.cancelLease({
      leaseId: reqBob.lease.leaseId,
      actorUserId: "bob",
      actorRole: "user",
      isAdmin: false,
      reason: "Switched to another cluster",
    });
    expect(cancelled.lease.status).toBe("cancelled");

    // 7. Audit trail records every lifecycle transition
    const audits = await mgr.getAuditTrail({ cluster: "hpc01", limit: 50 });
    const actions = audits.map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining([
      "activated",
      "queued",
      "release_blocked_residue",
      "released",
      "promoted",
      "cancelled",
    ]));
  });

  it("rejects leases on faulted or protected GPUs and requires written audit reason for admin override", async () => {
    const store = new InMemoryGpuLeaseStore();
    const telemetry = makeNodeWithProcesses(
      {
        1: [
          {
            pid: 9001,
            uid: 0,
            username: "bob",
            displayName: "Bob",
            command: "python train.py",
            usedMemoryMb: 18000,
            ownershipClass: "docker_container",
            slurmJobId: "",
            slurmPartition: "",
            containerId: "def456",
            containerName: "/Others-Training",
            containerImage: "pytorch:2.4",
            inferredOwner: "bob",
            isProtected: true,
            protectedPattern: "/Others-Training",
          },
        ],
        2: [
          {
            pid: 9002,
            uid: 2001,
            username: "alice",
            displayName: "Alice",
            command: "python train.py",
            usedMemoryMb: 6000,
            ownershipClass: "host_process",
            slurmJobId: "",
            slurmPartition: "",
            containerId: "",
            containerName: "",
            containerImage: "",
            inferredOwner: "alice",
            isProtected: false,
            protectedPattern: "",
          },
        ],
      },
      {
        0: { ownershipClass: "hardware_fault", faultReason: "Xid 79" },
      },
    );

    const mgr = new GpuLeaseManager(store, config, async () => telemetry);

    await expect(mgr.requestLease({
      cluster: "hpc01",
      nodeName: "gpu01",
      gpuIndices: [0],
      requesterUserId: "alice",
      requesterName: "Alice",
      purpose: "test",
      workloadMode: "container",
      actorUserId: "alice",
      actorRole: "user",
    })).rejects.toBeInstanceOf(GpuLeaseError);

    await expect(mgr.requestLease({
      cluster: "hpc01",
      nodeName: "gpu01",
      gpuIndices: [1],
      requesterUserId: "alice",
      requesterName: "Alice",
      purpose: "test",
      workloadMode: "container",
      actorUserId: "alice",
      actorRole: "user",
    })).rejects.toMatchObject({ code: "GPU_UNAVAILABLE" });

    // Lease on GPU 2 succeeds (with warning), then admin force-override requires reason
    const lease2 = await mgr.requestLease({
      cluster: "hpc01",
      nodeName: "gpu01",
      gpuIndices: [2],
      requesterUserId: "alice",
      requesterName: "Alice",
      purpose: "running",
      workloadMode: "container",
      actorUserId: "alice",
      actorRole: "user",
    });
    expect(lease2.warnings.length).toBeGreaterThan(0);

    await expect(mgr.releaseLease({
      leaseId: lease2.lease.leaseId,
      actorUserId: "admin",
      actorRole: "admin",
      isAdmin: true,
      forceOverride: true,
      overrideReason: "   ",
    })).rejects.toMatchObject({ code: "OVERRIDE_REASON_REQUIRED" });

    const overridden = await mgr.releaseLease({
      leaseId: lease2.lease.leaseId,
      actorUserId: "admin",
      actorRole: "admin",
      isAdmin: true,
      forceOverride: true,
      overrideReason: "Verified with owner during maintenance window",
    });
    expect(overridden.released).toBe(true);
    expect(overridden.lease.releaseOverrideBy).toBe("admin");
    expect(overridden.lease.releaseOverrideReason).toBe("Verified with owner during maintenance window");
  });
});

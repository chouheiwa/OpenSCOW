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

import { summarizeClusterTelemetry } from "./telemetry";
import {
  GpuDoctorFindingRecord,
  GpuLeaseRecord,
  GpuTelemetrySummaryRecord,
  NodeTelemetryRecord,
} from "./types";

const BYTES_PER_GIB = 1024 ** 3;

export interface GpuDoctorResult {
  checkedAt: string;
  overallStatus: "healthy" | "degraded" | "critical";
  criticalCount: number;
  warningCount: number;
  infoCount: number;
  findings: GpuDoctorFindingRecord[];
  summary: GpuTelemetrySummaryRecord;
}

/**
 * One-command governance & health audit (`labctl gpu doctor`).
 * Strictly read-only & advisory: NEVER kills non-Slurm processes or containers.
 */
export function runGpuDoctorAudit(params: {
  nodes: NodeTelemetryRecord[];
  leases: GpuLeaseRecord[];
  config: ResolvedGpuGovernanceConfig;
  nowMs?: number;
}): GpuDoctorResult {
  const nowMs = params.nowMs ?? Date.now();
  const findings: GpuDoctorFindingRecord[] = [];

  for (const node of params.nodes) {
    if (!node.reachable) {
      findings.push({
        severity: "critical",
        category: "node_unreachable",
        nodeName: node.nodeName,
        subject: node.host,
        message: `Node ${node.nodeName} (${node.host}) is unreachable: ${node.errorMessage || "telemetry timeout"}`,
        recommendation: "Verify SSH connectivity, host power/network health, and sshd status on the node.",
        protectedService: false,
      });
      continue;
    }

    // 1. Hardware faults (Xid / PCI rev ff / nvidia-smi failure)
    for (const fault of node.hardwareFaults) {
      const matchedGpu = node.gpus.find((g) => g.pciBusId && g.pciBusId === fault.pciBusId);
      findings.push({
        severity: fault.severity === "critical" ? "critical" : "warning",
        category: "hardware_fault",
        nodeName: node.nodeName,
        gpuIndex: matchedGpu?.index,
        subject: fault.pciBusId || `Xid-${fault.xidCode}`,
        message: fault.message,
        recommendation: fault.xidCode === 79 || fault.source === "pci_rev_ff"
          ? "GPU fell off the PCIe bus (Xid 79 / rev ff). Keep card excluded from scheduling; "
            + "inspect power/PCIe seating and schedule a clean node reboot."
          : "Inspect kernel dmesg and ECC/NVML health before scheduling critical training jobs on this GPU.",
        protectedService: false,
      });
    }

    // 2. Sustained 0%-util idle/zombie GPU holding
    for (const gpu of node.gpus) {
      if (gpu.idleWarning && !gpu.isProtected) {
        const ownerLabel = gpu.ownerDisplayName
          ? `${gpu.ownerUser} (${gpu.ownerDisplayName})`
          : (gpu.ownerUser || "unknown");
        const contextLabel = gpu.ownershipClass === "docker_container"
          ? `container ${gpu.containerName}`
          : (gpu.ownershipClass === "slurm_job" ? `Slurm job ${gpu.slurmJobId}` : "bare host process");

        findings.push({
          severity: "warning",
          category: "idle_holding",
          nodeName: node.nodeName,
          gpuIndex: gpu.index,
          subject: `${ownerLabel} [${contextLabel}]`,
          message: `GPU ${gpu.index} (${gpu.name}) holds ${gpu.memoryUsedMb} MiB VRAM at `
            + `${gpu.utilizationGpuPercent}% utilization for ${gpu.idleHoldingMinutes} min `
            + `(threshold: >=${params.config.idleDetection.vramThresholdMiB} MiB, `
            + `<${params.config.idleDetection.utilizationThresholdPercent}%, `
            + `>=${params.config.idleDetection.sustainedMinutes} min).`,
          recommendation: "Notify the owner to checkpoint or release the idle session. "
            + "OpenSCOW never auto-kills non-Slurm processes; manual admin intervention only if approved.",
          protectedService: false,
        });
      }
    }

    // 3. Protected service & container baseline health
    for (const svc of node.protectedServices) {
      if (svc.status !== "healthy") {
        findings.push({
          severity: "critical",
          category: "protected_service",
          nodeName: node.nodeName,
          subject: svc.name,
          message: `Protected ${svc.kind} "${svc.name}" `
            + `(matched "${svc.matchedPattern}") is ${svc.status}: ${svc.detail}`,
          recommendation: "Inspect infrastructure service logs immediately. "
            + "Do not remove or kill protected baseline services.",
          protectedService: true,
        });
      }
    }

    // 4. Disk & Host RAM safety margins
    for (const disk of node.disks) {
      if (disk.belowSafetyMargin) {
        const freeGb = disk.availableBytes / BYTES_PER_GIB;
        const criticalRoot = disk.isRoot && freeGb < Math.min(5, disk.safetyMarginGb * 0.5);
        findings.push({
          severity: criticalRoot ? "critical" : "warning",
          category: "disk_margin",
          nodeName: node.nodeName,
          subject: disk.mountPoint,
          message: `Mount ${disk.mountPoint} (${disk.filesystem}) has only ${freeGb.toFixed(1)} GiB free `
            + `(${disk.usePercent.toFixed(1)}% used), below ${disk.safetyMarginGb} GiB safety margin.`,
          recommendation: disk.isRoot
            ? "Protect root '/': move Docker overlays, HuggingFace/Torch caches, "
              + "and temp files onto shared storage / Scratch."
            : "Check user disk quotas (`labctl quota list`) and run shared cache reclaim (`lab-cache-reclaim`).",
          protectedService: false,
        });
      }
    }

    if (node.hostRamBelowMargin) {
      const availGb = node.hostRamAvailableMb / 1024;
      findings.push({
        severity: "warning",
        category: "ram_margin",
        nodeName: node.nodeName,
        subject: "Host RAM",
        message: `Available host RAM on ${node.nodeName} is ${availGb.toFixed(1)} GiB, `
          + `below ${params.config.safetyMargins.minFreeHostRamGb} GiB safety margin.`,
        recommendation: "Cap dataloader workers and OMP_NUM_THREADS / MKL_NUM_THREADS before launching new jobs.",
        protectedService: false,
      });
    }
  }

  // 5. Lease hygiene checks (expired leases with active processes, shadow collisions on active leases)
  const nodeMap = new Map<string, NodeTelemetryRecord>(params.nodes.map((n) => [n.nodeName, n]));
  for (const lease of params.leases) {
    if (lease.status !== "active" && lease.status !== "releasing") {
      continue;
    }
    const node = nodeMap.get(lease.nodeName);
    if (!node?.reachable) { continue; }

    if (lease.expiresAt && new Date(lease.expiresAt).getTime() < nowMs) {
      findings.push({
        severity: "warning",
        category: "lease_hygiene",
        nodeName: lease.nodeName,
        gpuIndex: lease.gpuIndices[0],
        subject: `Lease ${lease.leaseId} (${lease.requesterUserId})`,
        message: `Lease ${lease.leaseId} for ${lease.requesterUserId} on GPUs `
          + `[${lease.gpuIndices.join(",")}] expired at ${lease.expiresAt}.`,
        recommendation: "Ask requester to stop processes and run `labctl gpu lease release "
          + `${lease.leaseId}` + "`. Never auto-kill running containers.",
        protectedService: false,
      });
    }

    for (const idx of lease.gpuIndices) {
      const gpu = node.gpus.find((g) => g.index === idx);
      if (!gpu) { continue; }
      const foreignProc = gpu.processes.find(
        (p) => !p.isProtected && p.username && p.username !== lease.requesterUserId,
      );
      if (foreignProc) {
        findings.push({
          severity: "warning",
          category: "lease_hygiene",
          nodeName: lease.nodeName,
          gpuIndex: idx,
          subject: `Lease ${lease.leaseId} vs PID ${foreignProc.pid}`,
          message: `GPU ${idx} leased by ${lease.requesterUserId} has a process from ${foreignProc.username} `
            + `(${foreignProc.ownershipClass}, PID ${foreignProc.pid}, ${foreignProc.usedMemoryMb} MiB).`,
          recommendation: "Coordinate with both users via lab channels; soft-avoid collision on future launches.",
          protectedService: false,
        });
      }
    }
  }

  const criticalCount = findings.filter((f) => f.severity === "critical").length;
  const warningCount = findings.filter((f) => f.severity === "warning").length;
  const infoCount = findings.filter((f) => f.severity === "info").length;

  const overallStatus = criticalCount > 0
    ? "critical"
    : (warningCount > 0 ? "degraded" : "healthy");

  return {
    checkedAt: new Date(nowMs).toISOString(),
    overallStatus,
    criticalCount,
    warningCount,
    infoCount,
    findings,
    summary: summarizeClusterTelemetry(params.nodes, params.leases),
  };
}

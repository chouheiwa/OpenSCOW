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

import {
  apiRequest,
  buildAuthHeaders,
  buildDryRunPlan,
  requireBaseUrl,
} from "src/admin/http";
import { formatDryRunHuman, formatTable, outputData, ScowCliError } from "src/admin/output";
import {
  GpuDoctorCliResponse,
  GpuLeaseAuditCliResponse,
  GpuLeaseCancelCliResponse,
  GpuLeaseListCliResponse,
  GpuLeaseReleaseCliResponse,
  GpuLeaseRequestCliResponse,
  GpuRecommendCliResponse,
  GpuStatusCliResponse,
  ResolvedAdminContext,
} from "src/admin/types";

const BYTES_PER_GIB = 1024 ** 3;

/**
 * Parse human VRAM/RAM size strings into MiB:
 * e.g. "24G", "24GB", "24GiB" -> 24576; "16384M", "16384MiB", "16384" -> 16384.
 */
export function parseSizeToMb(raw: string | number, fieldName = "size"): number {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) {
      throw new ScowCliError({
        code: "VALIDATION_ERROR",
        message: `Invalid ${fieldName} "${raw}". Must be a non-negative number.`,
        exitCode: 2,
      });
    }
    return Math.round(raw);
  }

  const trimmed = raw.trim();
  const match = /^(\d+(?:\.\d+)?)\s*(t|tb|tib|g|gb|gib|m|mb|mib)?$/i.exec(trimmed);
  if (!match) {
    throw new ScowCliError({
      code: "VALIDATION_ERROR",
      message: `Invalid ${fieldName} "${raw}". Use formats like 24G, 16GB, 16384M, or 16384.`,
      exitCode: 2,
    });
  }
  const value = Number(match[1]);
  const unit = (match[2] ?? "m").toLowerCase();
  if (unit.startsWith("t")) {
    return Math.round(value * 1024 * 1024);
  }
  if (unit.startsWith("g")) {
    return Math.round(value * 1024);
  }
  return Math.round(value);
}

/**
 * Parse comma-separated GPU indices like "0,1" or "2".
 */
export function parseGpuIndices(raw: string): number[] {
  const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) {
    throw new ScowCliError({
      code: "VALIDATION_ERROR",
      message: "At least one GPU index must be provided (e.g. --gpus 0 or --gpus 0,1).",
      exitCode: 2,
    });
  }
  const indices: number[] = [];
  for (const p of parts) {
    if (!/^\d+$/.test(p)) {
      throw new ScowCliError({
        code: "VALIDATION_ERROR",
        message: `Invalid GPU index "${p}". Expected non-negative integer(s) separated by commas.`,
        exitCode: 2,
      });
    }
    indices.push(Number(p));
  }
  return Array.from(new Set(indices)).sort((a, b) => a - b);
}

export interface GpuStatusArgs {
  cluster?: string;
  node?: string;
  refresh?: boolean;
}

export async function handleGpuStatus(ctx: ResolvedAdminContext, args: GpuStatusArgs): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);
  const data = await apiRequest<GpuStatusCliResponse>(ctx, {
    method: "GET",
    url: `${baseUrl}/mis/api/gpu/status`,
    query: {
      cluster: args.cluster,
      nodeName: args.node,
      forceRefresh: args.refresh ? true : undefined,
    },
  });

  outputData(ctx.json, data, (res) => {
    if (!res.enabled) {
      return `GPU governance is disabled on cluster ${res.cluster}.`;
    }
    const lines: string[] = [];
    const s = res.summary;
    lines.push(
      `Cluster: ${res.cluster} | Nodes: ${s.reachableNodes}/${s.totalNodes} | `
      + `GPUs: ${s.totalGpus} (idle=${s.idleGpus}, slurm=${s.slurmGpus}, docker=${s.dockerGpus}, `
      + `host=${s.hostGpus}, fault=${s.faultedGpus}, idleWarn=${s.idleWarningGpus}) | `
      + `Leases: active=${s.activeLeases}, queued=${s.queuedLeases}`,
    );

    for (const node of res.nodes) {
      const rootDisk = node.disks.find((d) => d.isRoot);
      const dataDisk = node.disks.find((d) => d.isDataMount);
      const ramText = `${(node.hostRamAvailableMb / 1024).toFixed(0)}/${(node.hostRamTotalMb / 1024).toFixed(0)} GiB`;
      const rootText = rootDisk ? `${(rootDisk.availableBytes / BYTES_PER_GIB).toFixed(1)} GiB` : "N/A";
      const dataText = dataDisk ? `${(dataDisk.availableBytes / BYTES_PER_GIB).toFixed(1)} GiB` : "N/A";

      lines.push(
        `\nNode: ${node.nodeName} (${node.host}, partition=${node.partition}) `
        + `${node.reachable ? "ONLINE" : `UNREACHABLE: ${node.errorMessage}`}`,
      );
      lines.push(`  Host RAM Free: ${ramText} | Root / Free: ${rootText} | Data Free: ${dataText}`);
      if (node.hardwareFaults.length > 0) {
        lines.push(`  Xid / Hardware Faults: ${node.hardwareFaults.map((f) => f.message).join("; ")}`);
      }

      lines.push(formatTable(node.gpus, [
        { header: "IDX", value: (g) => String(g.index) },
        { header: "MODEL", value: (g) => g.name.replace(/^NVIDIA\s+/i, "") },
        { header: "CLASS", value: (g) => `${g.ownershipClass}${g.isProtected ? "*" : ""}` },
        {
          header: "OWNER/CONTEXT",
          value: (g) => {
            if (g.ownershipClass === "slurm_job") { return `${g.ownerUser} (job:${g.slurmJobId})`; }
            if (g.ownershipClass === "docker_container") { return `${g.containerName} (${g.ownerUser})`; }
            if (g.ownershipClass === "host_process") { return g.ownerUser || "-"; }
            if (g.ownershipClass === "hardware_fault") { return g.faultReason.slice(0, 32); }
            return "-";
          },
        },
        { header: "VRAM_MB", value: (g) => `${g.memoryUsedMb}/${g.memoryTotalMb}` },
        { header: "UTIL%", value: (g) => `${g.utilizationGpuPercent}%` },
        { header: "PWR", value: (g) => `${g.powerDrawW.toFixed(0)}W` },
        {
          header: "ALERT",
          value: (g) => (g.idleWarning ? `IDLE(${g.idleHoldingMinutes}m)` : (g.activeLeaseId || "-")),
        },
      ], "  No GPUs detected."));
    }

    if (res.storageGuidance?.nearOrOverQuota) {
      lines.push(`\n[Quota Warning] ${res.storageGuidance.warningMessage}`);
    }
    return lines.join("\n");
  });
}

export interface GpuRecommendArgs {
  cluster?: string;
  vram: string;
  gpus: number;
  for: "slurm" | "container";
  arch?: string;
  minRam?: string;
  minDiskGb?: number;
  preferNode?: string;
}

export async function handleGpuRecommend(ctx: ResolvedAdminContext, args: GpuRecommendArgs): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);
  const vramMb = parseSizeToMb(args.vram, "vram");
  const minHostRamMb = args.minRam ? parseSizeToMb(args.minRam, "min-ram") : undefined;

  if (!Number.isInteger(args.gpus) || args.gpus < 1) {
    throw new ScowCliError({
      code: "VALIDATION_ERROR",
      message: "--gpus must be a positive integer.",
      exitCode: 2,
    });
  }

  const data = await apiRequest<GpuRecommendCliResponse>(ctx, {
    method: "POST",
    url: `${baseUrl}/mis/api/gpu/recommend`,
    body: {
      cluster: args.cluster,
      vramMb,
      gpuCount: args.gpus,
      mode: args.for,
      preferredArchitecture: args.arch,
      minHostRamMb,
      minDataDiskGb: args.minDiskGb,
      preferNode: args.preferNode,
    },
  });

  if (!data.best) {
    process.exitCode = 1;
  }

  outputData(ctx.json, data, (res) => {
    if (!res.enabled) {
      return `GPU governance is disabled on cluster ${res.cluster}.`;
    }
    if (!res.best) {
      const reasons = res.rejectedNodes.map((r) => `  - ${r.nodeName}: ${r.reason}`).join("\n");
      return `No suitable GPU candidates found on cluster ${res.cluster}.\n${reasons}`;
    }
    const b = res.best;
    const lines: string[] = [
      `Recommended Node: ${b.nodeName} (${b.host}, partition=${b.partition})`,
      `GPU Model: ${b.gpuModel} | Total 4D Score: ${b.scoreBreakdown.totalScore}/100 `
        + `(health=${b.scoreBreakdown.healthPolicyScore}, vram=${b.scoreBreakdown.vramArchScore}, `
        + `margins=${b.scoreBreakdown.ramDiskQuotaScore}, balance=${b.scoreBreakdown.costBalanceScore})`,
      `CUDA_VISIBLE_DEVICES=${b.cudaVisibleDevices}`,
      `Forbidden/Occupied Indices: ${b.forbiddenGpuIndices.length > 0 ? b.forbiddenGpuIndices.join(",") : "none"}`,
      `Thread Caps: OMP_NUM_THREADS=${b.ompNumThreads}, MKL_NUM_THREADS=${b.mklNumThreads}`,
    ];
    if (b.warnings.length > 0) {
      lines.push("\nWarnings:");
      b.warnings.forEach((w) => lines.push(`  ! ${w}`));
    }
    lines.push("\nCompliant Launch Snippet:");
    lines.push(b.launchSnippet);
    return lines.join("\n");
  });
}

export interface GpuDoctorArgs {
  cluster?: string;
  node?: string;
}

export async function handleGpuDoctor(ctx: ResolvedAdminContext, args: GpuDoctorArgs): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);
  const data = await apiRequest<GpuDoctorCliResponse>(ctx, {
    method: "GET",
    url: `${baseUrl}/mis/api/gpu/doctor`,
    query: {
      cluster: args.cluster,
      nodeName: args.node,
    },
  });

  if (data.overallStatus === "critical") {
    process.exitCode = 1;
  }

  outputData(ctx.json, data, (res) => {
    const header = `GPU Doctor [${res.cluster}]: ${res.overallStatus.toUpperCase()} `
      + `(critical=${res.criticalCount}, warning=${res.warningCount}, info=${res.infoCount})`;
    if (res.findings.length === 0) {
      return `${header}\nAll GPUs, safety margins, and protected baseline services are healthy.`;
    }
    const table = formatTable(res.findings, [
      { header: "SEV", value: (f) => f.severity.toUpperCase() },
      { header: "CATEGORY", value: (f) => f.category },
      { header: "NODE", value: (f) => f.nodeName },
      { header: "GPU", value: (f) => (f.gpuIndex !== undefined ? String(f.gpuIndex) : "-") },
      { header: "SUBJECT", value: (f) => f.subject },
      { header: "MESSAGE", value: (f) => f.message },
    ]);
    return `${header}\n${table}`;
  });
}

export interface GpuLeaseListArgs {
  cluster?: string;
  node?: string;
  status?: string;
  user?: string;
  queueOnly?: boolean;
}

export async function handleGpuLeaseList(ctx: ResolvedAdminContext, args: GpuLeaseListArgs): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);
  const data = await apiRequest<GpuLeaseListCliResponse>(ctx, {
    method: "GET",
    url: `${baseUrl}/mis/api/gpu/leases`,
    query: {
      cluster: args.cluster,
      nodeName: args.node,
      status: args.status,
      requesterUserId: args.user,
    },
  });

  const filtered = args.queueOnly
    ? {
      cluster: data.cluster,
      leases: data.leases.filter((l) => l.status === "queued" || l.status === "active" || l.status === "releasing"),
    }
    : data;

  outputData(ctx.json, filtered, (res) => {
    return formatTable(res.leases, [
      { header: "LEASE_ID", value: (l) => l.leaseId },
      { header: "NODE", value: (l) => l.nodeName },
      { header: "GPUS", value: (l) => l.gpuIndices.join(",") },
      { header: "USER", value: (l) => l.requesterUserId },
      { header: "MODE", value: (l) => l.workloadMode },
      { header: "STATUS", value: (l) => `${l.status}${l.queuePosition > 0 ? `(#${l.queuePosition})` : ""}` },
      { header: "YIELD", value: (l) => (l.yieldWilling ? "yes" : "no") },
      { header: "EXPIRES_AT", value: (l) => l.expiresAt || "-" },
    ], "No GPU leases found.");
  });
}

export interface GpuLeaseRequestArgs {
  cluster?: string;
  node: string;
  gpus: string;
  user?: string;
  account?: string;
  purpose: string;
  mode: "container" | "slurm" | "exclusive";
  duration?: number;
  yield?: boolean;
  yieldFlagPath?: string;
  priority?: number;
}

export async function handleGpuLeaseRequest(ctx: ResolvedAdminContext, args: GpuLeaseRequestArgs): Promise<void> {
  const gpuIndices = parseGpuIndices(args.gpus);
  const baseUrl = requireBaseUrl(ctx);
  const url = `${baseUrl}/mis/api/gpu/leases/request`;
  const body = {
    cluster: args.cluster,
    nodeName: args.node,
    gpuIndices,
    requesterUserId: args.user,
    accountName: args.account,
    purpose: args.purpose,
    workloadMode: args.mode,
    durationMinutes: args.duration,
    yieldWilling: Boolean(args.yield),
    yieldFlagPath: args.yieldFlagPath,
    priority: args.priority,
  };

  if (ctx.dryRun) {
    const plan = buildDryRunPlan("POST", url, buildAuthHeaders(ctx, true), body);
    outputData(ctx.json, plan, formatDryRunHuman);
    return;
  }

  const res = await apiRequest<GpuLeaseRequestCliResponse>(ctx, {
    method: "POST",
    url,
    body,
  });

  outputData(ctx.json, res, (r) => {
    const l = r.lease;
    const pos = l.queuePosition > 0 ? ` (queue #${l.queuePosition})` : "";
    const warn = r.warnings.length > 0 ? `\nWarnings:\n${r.warnings.map((w) => `  ! ${w}`).join("\n")}` : "";
    return `Lease ${l.leaseId} ${l.status.toUpperCase()}${pos}: `
      + `${l.nodeName} GPUs [${l.gpuIndices.join(",")}] for ${l.requesterUserId}`
      + (l.expiresAt ? ` until ${l.expiresAt}` : "")
      + warn;
  });
}

export interface GpuLeaseReleaseArgs {
  leaseId: string;
  forceOverride?: boolean;
  reason?: string;
}

export async function handleGpuLeaseRelease(ctx: ResolvedAdminContext, args: GpuLeaseReleaseArgs): Promise<void> {
  if (args.forceOverride && !args.reason?.trim()) {
    throw new ScowCliError({
      code: "VALIDATION_ERROR",
      message: "--reason is mandatory when using --force-override.",
      exitCode: 2,
    });
  }

  const baseUrl = requireBaseUrl(ctx);
  const url = `${baseUrl}/mis/api/gpu/leases/release`;
  const body = {
    leaseId: args.leaseId,
    forceOverride: Boolean(args.forceOverride),
    overrideReason: args.reason,
  };

  if (ctx.dryRun) {
    const plan = buildDryRunPlan("POST", url, buildAuthHeaders(ctx, true), body);
    outputData(ctx.json, plan, formatDryRunHuman);
    return;
  }

  const res = await apiRequest<GpuLeaseReleaseCliResponse>(ctx, {
    method: "POST",
    url,
    body,
  });

  if (!res.released) {
    process.exitCode = 1;
  }

  outputData(ctx.json, res, (r) => {
    const promoted = r.promotedLeaseIds.length > 0
      ? `\nPromoted queued lease(s): ${r.promotedLeaseIds.join(", ")}`
      : "";
    return `${r.message}${promoted}`;
  });
}

export interface GpuLeaseCancelArgs {
  leaseId: string;
  reason?: string;
}

export async function handleGpuLeaseCancel(ctx: ResolvedAdminContext, args: GpuLeaseCancelArgs): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);
  const url = `${baseUrl}/mis/api/gpu/leases/cancel`;
  const body = {
    leaseId: args.leaseId,
    reason: args.reason,
  };

  if (ctx.dryRun) {
    const plan = buildDryRunPlan("POST", url, buildAuthHeaders(ctx, true), body);
    outputData(ctx.json, plan, formatDryRunHuman);
    return;
  }

  const res = await apiRequest<GpuLeaseCancelCliResponse>(ctx, {
    method: "POST",
    url,
    body,
  });

  outputData(ctx.json, res, (r) =>
    `Cancelled lease ${r.lease.leaseId} (${r.lease.nodeName} GPUs [${r.lease.gpuIndices.join(",")}]).`,
  );
}

export interface GpuLeaseAuditArgs {
  leaseId?: string;
  cluster?: string;
  limit?: number;
}

export async function handleGpuLeaseAudit(ctx: ResolvedAdminContext, args: GpuLeaseAuditArgs): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);
  const res = await apiRequest<GpuLeaseAuditCliResponse>(ctx, {
    method: "GET",
    url: `${baseUrl}/mis/api/gpu/leases/audit`,
    query: {
      leaseId: args.leaseId,
      cluster: args.cluster,
      limit: args.limit,
    },
  });

  outputData(ctx.json, res, (r) =>
    formatTable(r.entries, [
      { header: "ID", value: (e) => String(e.id) },
      { header: "TIME", value: (e) => e.createdAt },
      { header: "LEASE_ID", value: (e) => e.leaseId },
      { header: "ACTION", value: (e) => e.action },
      { header: "ACTOR", value: (e) => `${e.actorUserId} (${e.actorRole})` },
      { header: "DETAILS", value: (e) => e.details },
    ], "No lease audit entries found."),
  );
}

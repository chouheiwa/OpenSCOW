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

import { MySqlDriver, SqlEntityManager } from "@mikro-orm/mysql";
import { ResolvedGpuGovernanceConfig } from "@scow/config/build/gpuGovernance";
import { randomUUID } from "crypto";
import { GpuLease } from "src/entities/GpuLease";
import { GpuLeaseAuditLog } from "src/entities/GpuLeaseAuditLog";

import {
  GpuLeaseAuditRecord,
  GpuLeaseRecord,
  GpuLeaseStatus,
  GpuLeaseWorkloadMode,
  GpuProcessRecord,
  NodeTelemetryRecord,
} from "./types";

export type GpuLeaseErrorCode =
  | "INVALID_ARGUMENT"
  | "NOT_FOUND"
  | "PERMISSION_DENIED"
  | "LIMIT_EXCEEDED"
  | "INVALID_STATE"
  | "GPU_UNAVAILABLE"
  | "OVERRIDE_REASON_REQUIRED";

export class GpuLeaseError extends Error {
  constructor(public readonly code: GpuLeaseErrorCode, message: string) {
    super(message);
    this.name = "GpuLeaseError";
  }
}

export interface GpuLeaseFilter {
  cluster?: string;
  nodeName?: string;
  status?: string;
  requesterUserId?: string;
}

export interface GpuLeaseAuditFilter {
  leaseId?: string;
  cluster?: string;
  requesterUserId?: string;
  limit?: number;
}

export interface GpuLeaseStore {
  list(filter: GpuLeaseFilter): Promise<GpuLeaseRecord[]>;
  findById(leaseId: string): Promise<GpuLeaseRecord | undefined>;
  save(record: GpuLeaseRecord): Promise<GpuLeaseRecord>;
  appendAudit(entry: Omit<GpuLeaseAuditRecord, "id">): Promise<GpuLeaseAuditRecord>;
  listAudits(filter: GpuLeaseAuditFilter): Promise<GpuLeaseAuditRecord[]>;
}

function entityToRecord(e: GpuLease): GpuLeaseRecord {
  return {
    leaseId: e.leaseId,
    cluster: e.cluster,
    nodeName: e.nodeName,
    gpuIndices: Array.isArray(e.gpuIndices) ? [...e.gpuIndices] : [],
    requesterUserId: e.requesterUserId,
    requesterName: e.requesterName || "",
    accountName: e.accountName || "",
    purpose: e.purpose || "",
    workloadMode: e.workloadMode,
    status: e.status,
    priority: e.priority,
    durationMinutes: e.durationMinutes,
    yieldWilling: e.yieldWilling,
    yieldFlagPath: e.yieldFlagPath || "",
    createdAt: e.createdAt.toISOString(),
    activatedAt: e.activatedAt ? e.activatedAt.toISOString() : "",
    expiresAt: e.expiresAt ? e.expiresAt.toISOString() : "",
    releasedAt: e.releasedAt ? e.releasedAt.toISOString() : "",
    releaseResidueChecked: e.releaseResidueChecked,
    releaseOverrideBy: e.releaseOverrideBy || "",
    releaseOverrideReason: e.releaseOverrideReason || "",
    queuePosition: 0,
  };
}

export class MikroOrmGpuLeaseStore implements GpuLeaseStore {
  constructor(private readonly em: SqlEntityManager<MySqlDriver>) {}

  async list(filter: GpuLeaseFilter): Promise<GpuLeaseRecord[]> {
    const where: Record<string, unknown> = {};
    if (filter.cluster) { where.cluster = filter.cluster; }
    if (filter.nodeName) { where.nodeName = filter.nodeName; }
    if (filter.status) { where.status = filter.status; }
    if (filter.requesterUserId) { where.requesterUserId = filter.requesterUserId; }

    const rows = await this.em.find(GpuLease, where, {
      orderBy: { createdAt: "DESC" },
    });
    return rows.map(entityToRecord);
  }

  async findById(leaseId: string): Promise<GpuLeaseRecord | undefined> {
    const row = await this.em.findOne(GpuLease, { leaseId });
    return row ? entityToRecord(row) : undefined;
  }

  async save(record: GpuLeaseRecord): Promise<GpuLeaseRecord> {
    let entity = await this.em.findOne(GpuLease, { leaseId: record.leaseId });
    if (!entity) {
      entity = new GpuLease({
        leaseId: record.leaseId,
        cluster: record.cluster,
        nodeName: record.nodeName,
        gpuIndices: [...record.gpuIndices],
        requesterUserId: record.requesterUserId,
        requesterName: record.requesterName,
        accountName: record.accountName,
        purpose: record.purpose,
        workloadMode: record.workloadMode,
        status: record.status,
        priority: record.priority,
        durationMinutes: record.durationMinutes,
        yieldWilling: record.yieldWilling,
        yieldFlagPath: record.yieldFlagPath,
        createdAt: new Date(record.createdAt),
        activatedAt: record.activatedAt ? new Date(record.activatedAt) : undefined,
        expiresAt: record.expiresAt ? new Date(record.expiresAt) : undefined,
        releasedAt: record.releasedAt ? new Date(record.releasedAt) : undefined,
        releaseResidueChecked: record.releaseResidueChecked,
        releaseOverrideBy: record.releaseOverrideBy,
        releaseOverrideReason: record.releaseOverrideReason,
        updatedAt: new Date(),
      });
      this.em.persist(entity);
    } else {
      entity.status = record.status;
      entity.priority = record.priority;
      entity.activatedAt = record.activatedAt ? new Date(record.activatedAt) : undefined;
      entity.expiresAt = record.expiresAt ? new Date(record.expiresAt) : undefined;
      entity.releasedAt = record.releasedAt ? new Date(record.releasedAt) : undefined;
      entity.releaseResidueChecked = record.releaseResidueChecked;
      entity.releaseOverrideBy = record.releaseOverrideBy;
      entity.releaseOverrideReason = record.releaseOverrideReason;
      entity.updatedAt = new Date();
    }
    await this.em.flush();
    return entityToRecord(entity);
  }

  async appendAudit(entry: Omit<GpuLeaseAuditRecord, "id">): Promise<GpuLeaseAuditRecord> {
    const entity = new GpuLeaseAuditLog({
      leaseId: entry.leaseId,
      cluster: entry.cluster,
      action: entry.action,
      actorUserId: entry.actorUserId,
      actorRole: entry.actorRole,
      details: entry.details,
      createdAt: new Date(entry.createdAt),
    });
    this.em.persist(entity);
    await this.em.flush();
    return {
      id: entity.id,
      leaseId: entity.leaseId,
      cluster: entity.cluster,
      action: entity.action,
      actorUserId: entity.actorUserId,
      actorRole: entity.actorRole,
      details: entity.details,
      createdAt: entity.createdAt.toISOString(),
    };
  }

  async listAudits(filter: GpuLeaseAuditFilter): Promise<GpuLeaseAuditRecord[]> {
    const where: Record<string, unknown> = {};
    if (filter.leaseId) { where.leaseId = filter.leaseId; }
    if (filter.cluster) { where.cluster = filter.cluster; }
    if (filter.requesterUserId) {
      const userLeases = await this.em.find(GpuLease, { requesterUserId: filter.requesterUserId });
      const ids = userLeases.map((l) => l.leaseId);
      if (ids.length === 0) {
        return [];
      }
      where.leaseId = { $in: ids };
    }
    const rows = await this.em.find(GpuLeaseAuditLog, where, {
      orderBy: { createdAt: "DESC", id: "DESC" },
      limit: Math.min(200, Math.max(1, filter.limit ?? 50)),
    });
    return rows.map((r) => ({
      id: r.id,
      leaseId: r.leaseId,
      cluster: r.cluster,
      action: r.action,
      actorUserId: r.actorUserId,
      actorRole: r.actorRole,
      details: r.details,
      createdAt: r.createdAt.toISOString(),
    }));
  }
}

export class InMemoryGpuLeaseStore implements GpuLeaseStore {
  private readonly leases = new Map<string, GpuLeaseRecord>();
  private readonly audits: GpuLeaseAuditRecord[] = [];
  private nextAuditId = 1;

  async list(filter: GpuLeaseFilter): Promise<GpuLeaseRecord[]> {
    return Array.from(this.leases.values())
      .filter((l) => (!filter.cluster || l.cluster === filter.cluster)
        && (!filter.nodeName || l.nodeName === filter.nodeName)
        && (!filter.status || l.status === filter.status)
        && (!filter.requesterUserId || l.requesterUserId === filter.requesterUserId))
      .map((l) => ({ ...l, gpuIndices: [...l.gpuIndices]}))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async findById(leaseId: string): Promise<GpuLeaseRecord | undefined> {
    const found = this.leases.get(leaseId);
    return found ? { ...found, gpuIndices: [...found.gpuIndices]} : undefined;
  }

  async save(record: GpuLeaseRecord): Promise<GpuLeaseRecord> {
    const copy = { ...record, gpuIndices: [...record.gpuIndices]};
    this.leases.set(record.leaseId, copy);
    return { ...copy, gpuIndices: [...copy.gpuIndices]};
  }

  async appendAudit(entry: Omit<GpuLeaseAuditRecord, "id">): Promise<GpuLeaseAuditRecord> {
    const saved: GpuLeaseAuditRecord = {
      ...entry,
      id: this.nextAuditId++,
    };
    this.audits.push(saved);
    return { ...saved };
  }

  async listAudits(filter: GpuLeaseAuditFilter): Promise<GpuLeaseAuditRecord[]> {
    let allowedLeaseIds: Set<string> | undefined;
    if (filter.requesterUserId) {
      allowedLeaseIds = new Set(
        Array.from(this.leases.values())
          .filter((l) => l.requesterUserId === filter.requesterUserId)
          .map((l) => l.leaseId),
      );
    }

    const limit = Math.min(200, Math.max(1, filter.limit ?? 50));
    return this.audits
      .filter((a) => (!filter.leaseId || a.leaseId === filter.leaseId)
        && (!filter.cluster || a.cluster === filter.cluster)
        && (!allowedLeaseIds || allowedLeaseIds.has(a.leaseId)))
      .slice()
      .sort((a, b) => b.id - a.id)
      .slice(0, limit);
  }
}

function hasOverlap(a: number[], b: number[]): boolean {
  const setA = new Set(a);
  return b.some((x) => setA.has(x));
}

function compareQueuedOrder(a: GpuLeaseRecord, b: GpuLeaseRecord): number {
  if (b.priority !== a.priority) {
    return b.priority - a.priority;
  }
  const timeCmp = a.createdAt.localeCompare(b.createdAt);
  if (timeCmp !== 0) {
    return timeCmp;
  }
  return a.leaseId.localeCompare(b.leaseId);
}

/**
 * Find compute PIDs still held by the lease requester on the leased GPU(s).
 * Used by the Zero-Residue Release Gate.
 */
export function findRemainingRequesterProcesses(
  node: NodeTelemetryRecord | undefined,
  gpuIndices: number[],
  requesterUserId: string,
): GpuProcessRecord[] {
  if (!node?.reachable) {
    return [];
  }
  const targetSet = new Set(gpuIndices);
  const remaining: GpuProcessRecord[] = [];

  for (const gpu of node.gpus) {
    if (!targetSet.has(gpu.index)) {
      continue;
    }
    for (const proc of gpu.processes) {
      if (proc.isProtected) {
        continue;
      }
      const matchesRequester =
        proc.username === requesterUserId
        || proc.inferredOwner === requesterUserId
        || proc.containerName?.toLowerCase().includes(requesterUserId.toLowerCase());
      if (matchesRequester) {
        remaining.push(proc);
      }
    }
  }
  return remaining;
}

export interface RequestLeaseInput {
  cluster: string;
  nodeName: string;
  gpuIndices: number[];
  requesterUserId: string;
  requesterName: string;
  accountName?: string;
  purpose: string;
  workloadMode: GpuLeaseWorkloadMode;
  durationMinutes?: number;
  yieldWilling?: boolean;
  yieldFlagPath?: string;
  priority?: number;
  actorUserId: string;
  actorRole: string;
}

export interface ReleaseLeaseInput {
  leaseId: string;
  actorUserId: string;
  actorRole: string;
  isAdmin: boolean;
  forceOverride?: boolean;
  overrideReason?: string;
}

export interface ReleaseLeaseResult {
  released: boolean;
  lease: GpuLeaseRecord;
  remainingProcesses: GpuProcessRecord[];
  message: string;
  promotedLeaseIds: string[];
}

export interface CancelLeaseInput {
  leaseId: string;
  actorUserId: string;
  actorRole: string;
  isAdmin: boolean;
  reason?: string;
}

export type TelemetryFetcher = (cluster: string, nodeName: string) => Promise<NodeTelemetryRecord | undefined>;

export class GpuLeaseManager {
  constructor(
    private readonly store: GpuLeaseStore,
    private readonly config: ResolvedGpuGovernanceConfig,
    private readonly fetchNodeTelemetry: TelemetryFetcher,
    private readonly nowFn: () => number = () => Date.now(),
  ) {}

  private withQueuePositions(leases: GpuLeaseRecord[]): GpuLeaseRecord[] {
    const queuedByNode = new Map<string, GpuLeaseRecord[]>();
    for (const l of leases) {
      if (l.status === "queued") {
        const key = `${l.cluster}::${l.nodeName}`;
        const list = queuedByNode.get(key) ?? [];
        list.push(l);
        queuedByNode.set(key, list);
      }
    }
    const posMap = new Map<string, number>();
    for (const list of queuedByNode.values()) {
      list.sort(compareQueuedOrder);
      list.forEach((l, idx) => posMap.set(l.leaseId, idx + 1));
    }

    return leases.map((l) => ({
      ...l,
      queuePosition: posMap.get(l.leaseId) ?? 0,
    }));
  }

  /**
   * Expire past-due active leases (only marking expired — NEVER killing processes)
   * and promote queued leases whose target GPUs are free.
   */
  async sweepAndPromote(cluster: string, nodeName?: string): Promise<string[]> {
    const nowMs = this.nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const all = await this.store.list({ cluster, nodeName });

    // 1. Mark expired active leases (visibility & queue hygiene only, never kill processes)
    for (const lease of all) {
      if (lease.status === "active" && lease.expiresAt && new Date(lease.expiresAt).getTime() <= nowMs) {
        const node = await this.fetchNodeTelemetry(lease.cluster, lease.nodeName);
        const remaining = findRemainingRequesterProcesses(node, lease.gpuIndices, lease.requesterUserId);
        // Only auto-transition to expired if 0 remaining processes, otherwise keep visible for doctor audit
        if (remaining.length === 0) {
          lease.status = "expired";
          lease.releasedAt = nowIso;
          lease.releaseResidueChecked = true;
          await this.store.save(lease);
          await this.store.appendAudit({
            leaseId: lease.leaseId,
            cluster: lease.cluster,
            action: "expired",
            actorUserId: "system",
            actorRole: "system",
            details: JSON.stringify({
              reason: "Lease duration reached with 0 remaining compute PIDs",
              nodeName: lease.nodeName,
              gpuIndices: lease.gpuIndices,
            }),
            createdAt: nowIso,
          });
        }
      }
    }

    // 2. Promote queued leases in priority (desc) -> FIFO (asc) order when GPUs have no active lease overlap
    const refreshed = await this.store.list({ cluster, nodeName });
    const activeLeases = refreshed.filter((l) => l.status === "active" || l.status === "releasing");
    const queuedLeases = refreshed.filter((l) => l.status === "queued").sort(compareQueuedOrder);

    const promotedIds: string[] = [];
    for (const candidate of queuedLeases) {
      const conflicts = activeLeases.some(
        (a) => a.nodeName === candidate.nodeName && hasOverlap(a.gpuIndices, candidate.gpuIndices),
      );
      if (conflicts) {
        continue;
      }

      const node = await this.fetchNodeTelemetry(candidate.cluster, candidate.nodeName);
      if (node?.reachable) {
        const hasHardwareFaultOrProtected = candidate.gpuIndices.some((idx) => {
          const gpu = node.gpus.find((g) => g.index === idx);
          return gpu && (gpu.ownershipClass === "hardware_fault" || gpu.isProtected);
        });
        if (hasHardwareFaultOrProtected) {
          continue;
        }
      }

      candidate.status = "active";
      candidate.activatedAt = nowIso;
      candidate.expiresAt = new Date(nowMs + candidate.durationMinutes * 60_000).toISOString();
      await this.store.save(candidate);
      activeLeases.push(candidate);
      promotedIds.push(candidate.leaseId);

      await this.store.appendAudit({
        leaseId: candidate.leaseId,
        cluster: candidate.cluster,
        action: "promoted",
        actorUserId: "system",
        actorRole: "system",
        details: JSON.stringify({
          nodeName: candidate.nodeName,
          gpuIndices: candidate.gpuIndices,
          expiresAt: candidate.expiresAt,
        }),
        createdAt: nowIso,
      });
    }

    return promotedIds;
  }

  async listLeases(filter: GpuLeaseFilter): Promise<GpuLeaseRecord[]> {
    if (filter.cluster) {
      await this.sweepAndPromote(filter.cluster, filter.nodeName);
    }
    const allClusterLeases = await this.store.list({
      cluster: filter.cluster,
      nodeName: filter.nodeName,
    });
    const positioned = this.withQueuePositions(allClusterLeases);
    return positioned.filter(
      (l) => (!filter.status || l.status === filter.status)
        && (!filter.requesterUserId || l.requesterUserId === filter.requesterUserId),
    );
  }

  async requestLease(input: RequestLeaseInput): Promise<{ lease: GpuLeaseRecord; warnings: string[] }> {
    const uniqueIndices = Array.from(new Set(input.gpuIndices))
      .filter((n) => Number.isInteger(n) && n >= 0)
      .sort((a, b) => a - b);

    if (!input.nodeName.trim()) {
      throw new GpuLeaseError("INVALID_ARGUMENT", "nodeName is required.");
    }
    if (uniqueIndices.length === 0) {
      throw new GpuLeaseError("INVALID_ARGUMENT", "At least one valid GPU index is required.");
    }
    if (!input.requesterUserId.trim()) {
      throw new GpuLeaseError("INVALID_ARGUMENT", "requesterUserId is required.");
    }

    const durationMinutes = input.durationMinutes ?? this.config.lease.defaultDurationMinutes;
    if (durationMinutes < 15 || durationMinutes > this.config.lease.maxDurationMinutes) {
      throw new GpuLeaseError(
        "INVALID_ARGUMENT",
        `durationMinutes must be between 15 and ${this.config.lease.maxDurationMinutes}.`,
      );
    }

    await this.sweepAndPromote(input.cluster, input.nodeName);

    const existingCluster = await this.store.list({ cluster: input.cluster });
    const userActiveOrQueued = existingCluster.filter(
      (l) => l.requesterUserId === input.requesterUserId
        && (l.status === "active" || l.status === "queued" || l.status === "releasing"),
    );
    if (userActiveOrQueued.length >= this.config.lease.maxActiveLeasesPerUser) {
      throw new GpuLeaseError(
        "LIMIT_EXCEEDED",
        `User ${input.requesterUserId} already has ${userActiveOrQueued.length} active/queued lease(s) `
          + `(max ${this.config.lease.maxActiveLeasesPerUser}). Release or cancel one before requesting another.`,
      );
    }

    const warnings: string[] = [];
    const node = await this.fetchNodeTelemetry(input.cluster, input.nodeName);
    if (node?.reachable) {
      for (const idx of uniqueIndices) {
        const gpu = node.gpus.find((g) => g.index === idx);
        if (!gpu) {
          throw new GpuLeaseError(
            "GPU_UNAVAILABLE",
            `GPU index ${idx} does not exist on node ${input.nodeName}.`,
          );
        }
        if (gpu.ownershipClass === "hardware_fault") {
          throw new GpuLeaseError(
            "GPU_UNAVAILABLE",
            `GPU ${idx} on ${input.nodeName} has a hardware fault (${gpu.faultReason}) and cannot be leased.`,
          );
        }
        if (gpu.isProtected) {
          throw new GpuLeaseError(
            "GPU_UNAVAILABLE",
            `GPU ${idx} on ${input.nodeName} is held by a protected service/container `
              + `(${gpu.containerName || "protected"}) and cannot be leased.`,
          );
        }
        if (gpu.ownershipClass === "docker_container" || gpu.ownershipClass === "host_process") {
          warnings.push(
            `GPU ${idx} currently has a non-Slurm ${gpu.ownershipClass} process by `
              + `${gpu.ownerUser || "unknown"} (${gpu.memoryUsedMb} MiB VRAM). Coordinate before launching.`,
          );
        } else if (gpu.ownershipClass === "slurm_job") {
          warnings.push(
            `GPU ${idx} currently runs Slurm job ${gpu.slurmJobId} by ${gpu.ownerUser || "unknown"}.`,
          );
        }
      }
    }

    const overlappingActive = existingCluster.some(
      (l) => l.nodeName === input.nodeName
        && (l.status === "active" || l.status === "releasing")
        && hasOverlap(l.gpuIndices, uniqueIndices),
    );

    const nowMs = this.nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const leaseId = `lease-${randomUUID().slice(0, 8)}`;
    const initialStatus: GpuLeaseStatus = overlappingActive ? "queued" : "active";

    const record: GpuLeaseRecord = {
      leaseId,
      cluster: input.cluster,
      nodeName: input.nodeName,
      gpuIndices: uniqueIndices,
      requesterUserId: input.requesterUserId,
      requesterName: input.requesterName || input.requesterUserId,
      accountName: input.accountName ?? "",
      purpose: input.purpose.trim(),
      workloadMode: input.workloadMode,
      status: initialStatus,
      priority: input.priority ?? 0,
      durationMinutes,
      yieldWilling: Boolean(input.yieldWilling),
      yieldFlagPath: input.yieldFlagPath?.trim()
        || (input.yieldWilling ? `/tmp/YIELD_GPU_${input.requesterUserId}.flag` : ""),
      createdAt: nowIso,
      activatedAt: initialStatus === "active" ? nowIso : "",
      expiresAt: initialStatus === "active"
        ? new Date(nowMs + durationMinutes * 60_000).toISOString()
        : "",
      releasedAt: "",
      releaseResidueChecked: false,
      releaseOverrideBy: "",
      releaseOverrideReason: "",
      queuePosition: 0,
    };

    const saved = await this.store.save(record);
    await this.store.appendAudit({
      leaseId: saved.leaseId,
      cluster: saved.cluster,
      action: initialStatus === "active" ? "activated" : "queued",
      actorUserId: input.actorUserId,
      actorRole: input.actorRole,
      details: JSON.stringify({
        nodeName: saved.nodeName,
        gpuIndices: saved.gpuIndices,
        requesterUserId: saved.requesterUserId,
        workloadMode: saved.workloadMode,
        durationMinutes: saved.durationMinutes,
        yieldWilling: saved.yieldWilling,
        purpose: saved.purpose,
      }),
      createdAt: nowIso,
    });

    const positioned = this.withQueuePositions(
      await this.store.list({ cluster: input.cluster, nodeName: input.nodeName }),
    );
    const withPos = positioned.find((l) => l.leaseId === saved.leaseId) ?? saved;
    return { lease: withPos, warnings };
  }

  /**
   * Release an active/releasing lease with the Zero-Residue Release Gate:
   * Verifies via real-time GPU telemetry that requester has 0 remaining compute PIDs on the leased GPU(s)
   * unless an admin explicitly supplies forceOverride + overrideReason.
   */
  async releaseLease(input: ReleaseLeaseInput): Promise<ReleaseLeaseResult> {
    const lease = await this.store.findById(input.leaseId);
    if (!lease) {
      throw new GpuLeaseError("NOT_FOUND", `Lease ${input.leaseId} not found.`);
    }
    if (!input.isAdmin && lease.requesterUserId !== input.actorUserId) {
      throw new GpuLeaseError("PERMISSION_DENIED", "Only the lease owner or an administrator may release this lease.");
    }
    if (lease.status !== "active" && lease.status !== "releasing") {
      throw new GpuLeaseError(
        "INVALID_STATE",
        `Lease ${lease.leaseId} is in state "${lease.status}" and cannot be released.`,
      );
    }

    const nowMs = this.nowFn();
    const nowIso = new Date(nowMs).toISOString();

    // Move to releasing while verifying telemetry residue
    if (lease.status !== "releasing") {
      lease.status = "releasing";
      await this.store.save(lease);
    }

    const node = await this.fetchNodeTelemetry(lease.cluster, lease.nodeName);
    const remainingProcesses = this.config.lease.requireZeroResidueOnRelease
      ? findRemainingRequesterProcesses(node, lease.gpuIndices, lease.requesterUserId)
      : [];

    const wantsOverride = Boolean(input.forceOverride);
    if (wantsOverride) {
      if (!input.isAdmin) {
        throw new GpuLeaseError(
          "PERMISSION_DENIED",
          "Force-override release is strictly restricted to platform or tenant administrators.",
        );
      }
      if (!input.overrideReason?.trim()) {
        throw new GpuLeaseError(
          "OVERRIDE_REASON_REQUIRED",
          "An explicit audit overrideReason is required for admin force-override release.",
        );
      }
    }

    if (remainingProcesses.length > 0 && !wantsOverride) {
      const pidList = remainingProcesses.map((p) => `PID ${p.pid} (${p.usedMemoryMb} MiB)`).join(", ");
      await this.store.appendAudit({
        leaseId: lease.leaseId,
        cluster: lease.cluster,
        action: "release_blocked_residue",
        actorUserId: input.actorUserId,
        actorRole: input.actorRole,
        details: JSON.stringify({
          nodeName: lease.nodeName,
          gpuIndices: lease.gpuIndices,
          remainingPids: remainingProcesses.map((p) => ({
            pid: p.pid,
            usedMemoryMb: p.usedMemoryMb,
            ownershipClass: p.ownershipClass,
            command: p.command,
          })),
        }),
        createdAt: nowIso,
      });

      return {
        released: false,
        lease,
        remainingProcesses,
        message: `Zero-residue check blocked release of ${lease.leaseId}: `
          + `${remainingProcesses.length} compute process(es) still active on GPU(s) `
          + `[${lease.gpuIndices.join(",")}]: ${pidList}. Stop these processes cleanly and retry release.`,
        promotedLeaseIds: [],
      };
    }

    lease.status = "released";
    lease.releasedAt = nowIso;
    lease.releaseResidueChecked = remainingProcesses.length === 0;
    if (wantsOverride && remainingProcesses.length > 0) {
      lease.releaseOverrideBy = input.actorUserId;
      lease.releaseOverrideReason = input.overrideReason!.trim();
    }
    const saved = await this.store.save(lease);

    await this.store.appendAudit({
      leaseId: saved.leaseId,
      cluster: saved.cluster,
      action: wantsOverride && remainingProcesses.length > 0 ? "release_force_override" : "released",
      actorUserId: input.actorUserId,
      actorRole: input.actorRole,
      details: JSON.stringify({
        nodeName: saved.nodeName,
        gpuIndices: saved.gpuIndices,
        residueChecked: saved.releaseResidueChecked,
        remainingPidCount: remainingProcesses.length,
        overrideReason: saved.releaseOverrideReason || undefined,
      }),
      createdAt: nowIso,
    });

    const promotedLeaseIds = await this.sweepAndPromote(saved.cluster, saved.nodeName);

    return {
      released: true,
      lease: saved,
      remainingProcesses,
      message: wantsOverride && remainingProcesses.length > 0
        ? `Lease ${saved.leaseId} released via admin override (reason: ${saved.releaseOverrideReason}).`
        : `Lease ${saved.leaseId} verified with 0 remaining compute PIDs and released cleanly.`,
      promotedLeaseIds,
    };
  }

  async cancelLease(input: CancelLeaseInput): Promise<{ lease: GpuLeaseRecord; promotedLeaseIds: string[] }> {
    const lease = await this.store.findById(input.leaseId);
    if (!lease) {
      throw new GpuLeaseError("NOT_FOUND", `Lease ${input.leaseId} not found.`);
    }
    if (!input.isAdmin && lease.requesterUserId !== input.actorUserId) {
      throw new GpuLeaseError("PERMISSION_DENIED", "Only the lease owner or an administrator may cancel this lease.");
    }
    if (lease.status !== "queued") {
      throw new GpuLeaseError(
        "INVALID_STATE",
        `Only queued leases can be cancelled directly (current status: "${lease.status}"). `
          + "Use release with zero-residue verification for active leases.",
      );
    }

    const nowIso = new Date(this.nowFn()).toISOString();
    lease.status = "cancelled";
    lease.releasedAt = nowIso;
    const saved = await this.store.save(lease);

    await this.store.appendAudit({
      leaseId: saved.leaseId,
      cluster: saved.cluster,
      action: "cancelled",
      actorUserId: input.actorUserId,
      actorRole: input.actorRole,
      details: JSON.stringify({
        reason: input.reason?.trim() || "Cancelled by requester",
        nodeName: saved.nodeName,
        gpuIndices: saved.gpuIndices,
      }),
      createdAt: nowIso,
    });

    const promotedLeaseIds = await this.sweepAndPromote(saved.cluster, saved.nodeName);
    return { lease: saved, promotedLeaseIds };
  }

  async getAuditTrail(filter: GpuLeaseAuditFilter): Promise<GpuLeaseAuditRecord[]> {
    return await this.store.listAudits(filter);
  }
}

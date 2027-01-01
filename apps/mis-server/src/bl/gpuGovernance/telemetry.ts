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
  NormalizedGpuNodeConfig,
  ResolvedGpuGovernanceConfig,
} from "@scow/config/build/gpuGovernance";
import { CommandResult, CommandSpec, RemoteCommandRunner } from "src/bl/storageQuota";

import {
  GpuDeviceRecord,
  GpuLeaseRecord,
  GpuOwnershipClass,
  GpuProcessOwnershipClass,
  GpuProcessRecord,
  GpuTelemetrySummaryRecord,
  HardwareFaultRecord,
  NodeDiskRecord,
  NodeTelemetryRecord,
  ProtectedServiceRecord,
} from "./types";

const BYTES_PER_GIB = 1024 ** 3;
const CRITICAL_XID_CODES = new Set([48, 63, 64, 74, 79, 94, 95]);

export interface RawGpuRow {
  index: number;
  uuid: string;
  name: string;
  pciBusId: string;
  memoryUsedMb: number;
  memoryTotalMb: number;
  utilizationGpuPercent: number;
  utilizationMemoryPercent: number;
  temperatureC: number;
  powerDrawW: number;
  powerLimitW: number;
  hasError: boolean;
  errorMessage: string;
}

export interface RawComputeAppRow {
  gpuUuid: string;
  pid: number;
  processName: string;
  usedMemoryMb: number;
}

export interface RawProcMetadata {
  pid: number;
  uid: number;
  username: string;
  command: string;
  cgroup: string;
}

export interface RawDockerContainer {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  labels: Record<string, string>;
  inferredOwner: string;
}

export interface RawSlurmJob {
  jobId: string;
  username: string;
  partition: string;
  state: string;
  nodeList: string;
  gres: string;
}

export interface RawSystemdUnit {
  name: string;
  activeState: string;
  subState: string;
}

export function normalizePciBusId(busId: string): string {
  const cleaned = busId.trim().toLowerCase();
  // Normalize 00000000:3b:00.0 -> 0000:3b:00.0 or 3b:00.0 -> 0000:3b:00.0
  const fullMatch = /^0*([0-9a-f]{1,4}):([0-9a-f]{2}):([0-9a-f]{2})\.([0-9a-f])$/.exec(cleaned);
  if (fullMatch) {
    return `${fullMatch[1].padStart(4, "0")}:${fullMatch[2]}:${fullMatch[3]}.${fullMatch[4]}`;
  }
  const shortMatch = /^([0-9a-f]{2}):([0-9a-f]{2})\.([0-9a-f])$/.exec(cleaned);
  if (shortMatch) {
    return `0000:${shortMatch[1]}:${shortMatch[2]}.${shortMatch[3]}`;
  }
  return cleaned;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}

function globToRegex(pattern: string): RegExp {
  const parts = pattern.split("*").map(escapeRegExp);
  return new RegExp(`^${parts.join(".*")}$`, "i");
}

/**
 * Matches a service/container/process name against protected wildcard patterns.
 * Normalizes optional leading '/' for Docker container names (e.g. '/Others-Training').
 */
export function matchProtectedPattern(
  candidate: string,
  patterns: readonly string[],
): string | undefined {
  const trimmed = candidate.trim();
  if (!trimmed) {
    return undefined;
  }
  const withoutSlash = trimmed.replace(/^\/+/, "");
  const withSlash = `/${withoutSlash}`;

  for (const rawPattern of patterns) {
    const pattern = rawPattern.trim();
    if (!pattern) {
      continue;
    }
    const regex = globToRegex(pattern);
    if (regex.test(trimmed) || regex.test(withoutSlash) || regex.test(withSlash)) {
      return pattern;
    }
    const normalizedPattern = pattern.replace(/^\/+/, "");
    if (normalizedPattern !== pattern) {
      const altRegex = globToRegex(normalizedPattern);
      if (altRegex.test(withoutSlash)) {
        return pattern;
      }
    }
  }
  return undefined;
}

function parseNumericField(raw: string | undefined, fallback = 0): number {
  if (!raw) { return fallback; }
  const cleaned = raw.trim();
  if (!cleaned || cleaned === "[N/A]" || cleaned === "[Not Supported]" || cleaned === "N/A") {
    return fallback;
  }
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : fallback;
}

/**
 * Parse output of:
 * nvidia-smi --query-gpu=index,uuid,name,pci.bus_id,memory.used,memory.total,
 *   utilization.gpu,utilization.memory,temperature.gpu,power.draw,power.limit
 *   --format=csv,noheader,nounits
 */
export function parseNvidiaSmiGpuCsv(stdout: string): {
  gpus: RawGpuRow[];
  globalError?: string;
} {
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    return { gpus: []};
  }

  const combinedLower = stdout.toLowerCase();
  if (
    lines.length === 1
    && (combinedLower.includes("unable to determine the device handle")
      || combinedLower.includes("gpu is lost")
      || combinedLower.includes("nvidia-smi has failed")
      || combinedLower.includes("couldn't communicate with the nvidia driver"))
  ) {
    return { gpus: [], globalError: lines[0] };
  }

  const gpus: RawGpuRow[] = [];
  for (const line of lines) {
    const lower = line.toLowerCase();
    if (
      lower.includes("unable to determine the device handle")
      || lower.includes("gpu is lost")
      || lower.includes("unknown error")
    ) {
      const pciMatch = /([0-9a-f]{4,8}:[0-9a-f]{2}:[0-9a-f]{2}\.[0-9a-f])/i.exec(line);
      gpus.push({
        index: gpus.length,
        uuid: `FAULT-${gpus.length}`,
        name: "Faulted NVIDIA GPU",
        pciBusId: pciMatch ? normalizePciBusId(pciMatch[1]) : "",
        memoryUsedMb: 0,
        memoryTotalMb: 0,
        utilizationGpuPercent: 0,
        utilizationMemoryPercent: 0,
        temperatureC: 0,
        powerDrawW: 0,
        powerLimitW: 0,
        hasError: true,
        errorMessage: line,
      });
      continue;
    }

    const parts = line.split(",").map((p) => p.trim());
    if (parts.length < 11) {
      continue;
    }

    const index = Number(parts[0]);
    if (!Number.isInteger(index) || index < 0) {
      continue;
    }

    const hasErrToken = parts.some((p) => /err!|unknown error|gpu is lost/i.test(p));
    gpus.push({
      index,
      uuid: parts[1],
      name: parts[2],
      pciBusId: normalizePciBusId(parts[3]),
      memoryUsedMb: parseNumericField(parts[4]),
      memoryTotalMb: parseNumericField(parts[5]),
      utilizationGpuPercent: parseNumericField(parts[6]),
      utilizationMemoryPercent: parseNumericField(parts[7]),
      temperatureC: parseNumericField(parts[8]),
      powerDrawW: parseNumericField(parts[9]),
      powerLimitW: parseNumericField(parts[10]),
      hasError: hasErrToken,
      errorMessage: hasErrToken ? `nvidia-smi reported error on GPU ${index}: ${line}` : "",
    });
  }

  return { gpus };
}

/**
 * Parse output of:
 * nvidia-smi --query-compute-apps=gpu_uuid,pid,process_name,used_gpu_memory --format=csv,noheader,nounits
 */
export function parseNvidiaSmiComputeAppsCsv(stdout: string): RawComputeAppRow[] {
  const rows: RawComputeAppRow[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /no running processes found/i.test(line)) {
      continue;
    }
    const parts = line.split(",").map((p) => p.trim());
    if (parts.length < 4) {
      continue;
    }
    const pid = Number(parts[1]);
    if (!Number.isInteger(pid) || pid <= 0) {
      continue;
    }
    rows.push({
      gpuUuid: parts[0],
      pid,
      processName: parts[2],
      usedMemoryMb: parseNumericField(parts[3]),
    });
  }
  return rows;
}

/**
 * Extract Slurm Job ID from `/proc/<pid>/cgroup` text (supports cgroup v1 & v2).
 * Examples:
 * - 0::/system.slice/slurmstepd.scope/job_12345/step_0/user/task_0
 * - 5:freezer:/slurm/uid_2001/job_98765/step_batch
 */
export function extractSlurmJobFromCgroup(cgroupText: string): string | undefined {
  if (!cgroupText) {
    return undefined;
  }
  const jobMatch = /(?:slurm[^/\n]*\/(?:uid_\d+\/)?|slurmstepd\.scope\/)job_(\d+)/i.exec(cgroupText);
  if (jobMatch) {
    return jobMatch[1];
  }
  const fallbackMatch = /\/slurm\/.*\/job_(\d+)/i.exec(cgroupText);
  return fallbackMatch ? fallbackMatch[1] : undefined;
}

/**
 * Extract Docker / containerd / Podman container ID from `/proc/<pid>/cgroup` text.
 * Supports cgroup v1 & v2 systemd/cgroupfs drivers.
 */
export function extractDockerContainerIdFromCgroup(cgroupText: string): string | undefined {
  if (!cgroupText) {
    return undefined;
  }
  const patterns = [
    /docker-([0-9a-f]{12,64})\.scope/i,
    /\/docker\/([0-9a-f]{12,64})/i,
    /cri-containerd-([0-9a-f]{12,64})\.scope/i,
    /containerd\/([0-9a-f]{12,64})/i,
    /libpod-([0-9a-f]{12,64})\.scope/i,
  ];
  for (const regex of patterns) {
    const match = regex.exec(cgroupText);
    if (match) {
      return match[1];
    }
  }
  return undefined;
}

/**
 * Parse structured per-PID probe output formatted as:
 * PID=<pid>\tUID=<uid>\tUSER=<user>\tCMD=<cmd>
 * CGROUP_BEGIN
 * <lines from /proc/<pid>/cgroup>
 * CGROUP_END
 */
export function parseProcInfoOutput(stdout: string): Map<number, RawProcMetadata> {
  const result = new Map<number, RawProcMetadata>();
  const lines = stdout.split(/\r?\n/);

  let current: RawProcMetadata | undefined;
  let inCgroup = false;
  let cgroupLines: string[] = [];

  for (const rawLine of lines) {
    if (rawLine.startsWith("PID=")) {
      if (current) {
        current.cgroup = cgroupLines.join("\n");
        result.set(current.pid, current);
      }
      const fields = rawLine.split("\t");
      const map: Record<string, string> = {};
      for (const f of fields) {
        const idx = f.indexOf("=");
        if (idx > 0) {
          map[f.slice(0, idx)] = f.slice(idx + 1);
        }
      }
      const pid = Number(map.PID);
      const uid = Number(map.UID ?? -1);
      if (Number.isInteger(pid) && pid > 0) {
        current = {
          pid,
          uid: Number.isFinite(uid) ? uid : -1,
          username: (map.USER || "").trim(),
          command: (map.CMD || "").trim(),
          cgroup: "",
        };
      } else {
        current = undefined;
      }
      inCgroup = false;
      cgroupLines = [];
      continue;
    }

    if (rawLine.trim() === "CGROUP_BEGIN") {
      inCgroup = true;
      continue;
    }
    if (rawLine.trim() === "CGROUP_END") {
      inCgroup = false;
      if (current) {
        current.cgroup = cgroupLines.join("\n");
        result.set(current.pid, current);
      }
      current = undefined;
      cgroupLines = [];
      continue;
    }
    if (inCgroup && current) {
      cgroupLines.push(rawLine);
    }
  }

  if (current) {
    current.cgroup = cgroupLines.join("\n");
    result.set(current.pid, current);
  }

  return result;
}

/**
 * Infer owner username for a Docker container from labels, mounts, or container name.
 */
export function inferDockerOwner(
  name: string,
  labels: Record<string, string>,
  mounts?: string[],
): string {
  const labelKeys = ["scow.user", "com.openscow.user", "owner", "user", "lab.owner", "maintainer"];
  for (const key of labelKeys) {
    const val = labels[key]?.trim();
    if (val) {
      return val;
    }
  }
  if (mounts) {
    for (const m of mounts) {
      const homeMatch = /\/(?:mnt\/storage\/)?home\/([a-z][a-z0-9_-]{1,31})(?:\/|$)/i.exec(m);
      if (homeMatch) {
        return homeMatch[1];
      }
    }
  }
  const cleanName = name.replace(/^\/+/, "");
  const namePrefix = /^([a-z][a-z0-9_-]{1,20})[-_](?:train|dev|gpu|jupyter|pytorch|vllm)/i.exec(cleanName);
  if (namePrefix) {
    return namePrefix[1];
  }
  return cleanName || "docker";
}

/**
 * Parse `docker inspect` JSON array OR `docker ps --format '{{json .}}'` NDJSON lines.
 */
export function parseDockerContainersOutput(stdout: string): RawDockerContainer[] {
  const trimmed = stdout.trim();
  if (!trimmed) {
    return [];
  }

  const containers: RawDockerContainer[] = [];

  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>[];
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const id = String(item.Id ?? item.ID ?? "");
          const name = String(item.Name ?? item.Names ?? "");
          const config = (item.Config ?? {}) as Record<string, unknown>;
          const stateObj = (item.State ?? {}) as Record<string, unknown>;
          const labels = ((config.Labels ?? {}) as Record<string, string>) || {};
          const image = String(config.Image ?? item.Image ?? "");
          const rawMounts = Array.isArray(item.Mounts)
            ? (item.Mounts as Record<string, unknown>[]).map((m) => String(m.Source ?? ""))
            : [];
          const state = String(stateObj.Status ?? item.State ?? "running");
          const status = stateObj.Running ? "Up" : state;
          if (!id && !name) { continue; }
          containers.push({
            id,
            name: name.startsWith("/") ? name : (name ? `/${name}` : ""),
            image,
            state,
            status,
            labels,
            inferredOwner: inferDockerOwner(name, labels, rawMounts),
          });
        }
        return containers;
      }
    } catch {
      // Fall through to NDJSON parsing
    }
  }

  for (const line of trimmed.split(/\r?\n/)) {
    const clean = line.trim();
    if (!clean) { continue; }
    try {
      const item = JSON.parse(clean) as Record<string, unknown>;
      const id = String(item.ID ?? item.Id ?? "");
      const rawName = String(item.Names ?? item.Name ?? "");
      const name = rawName ? (rawName.startsWith("/") ? rawName : `/${rawName}`) : "";
      const image = String(item.Image ?? "");
      const state = String(item.State ?? "running");
      const status = String(item.Status ?? state);
      const labelsStr = String(item.Labels ?? "");
      const labels: Record<string, string> = {};
      if (labelsStr) {
        for (const pair of labelsStr.split(",")) {
          const idx = pair.indexOf("=");
          if (idx > 0) {
            labels[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
          }
        }
      }
      if (!id && !name) { continue; }
      containers.push({
        id,
        name,
        image,
        state,
        status,
        labels,
        inferredOwner: inferDockerOwner(name, labels),
      });
    } catch {
      // Ignore non-JSON lines
    }
  }

  return containers;
}

/**
 * Parse `squeue -h -o "%i|%u|%P|%T|%N|%b"` output.
 */
export function parseSlurmQueueOutput(stdout: string): RawSlurmJob[] {
  const jobs: RawSlurmJob[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) { continue; }
    const parts = line.split("|");
    if (parts.length < 5) { continue; }
    const jobId = parts[0].trim();
    const username = parts[1].trim();
    const partition = parts[2].trim();
    const state = parts[3].trim();
    const nodeList = parts[4].trim();
    const gres = (parts[5] ?? "").trim();
    if (!jobId) { continue; }
    jobs.push({ jobId, username, partition, state, nodeList, gres });
  }
  return jobs;
}

/**
 * Parse `/proc/meminfo` into total & available RAM in MiB.
 */
export function parseMemInfo(stdout: string): { totalMb: number; availableMb: number } {
  const valuesKb: Record<string, number> = {};
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^([A-Za-z0-9_()]+):\s+(\d+)\s*kB/i.exec(line.trim());
    if (match) {
      valuesKb[match[1]] = Number(match[2]);
    }
  }
  const totalKb = valuesKb.MemTotal ?? 0;
  const availableKb = valuesKb.MemAvailable !== undefined
    ? valuesKb.MemAvailable
    : (valuesKb.MemFree ?? 0) + (valuesKb.Buffers ?? 0) + (valuesKb.Cached ?? 0);

  return {
    totalMb: Math.round(totalKb / 1024),
    availableMb: Math.round(availableKb / 1024),
  };
}

/**
 * Parse `df -P -B1` output into disk headroom records, highlighting `/` and data mount.
 */
export function parseDiskHeadroom(
  stdout: string,
  safetyMargins: ResolvedGpuGovernanceConfig["safetyMargins"],
): NodeDiskRecord[] {
  const disks: NodeDiskRecord[] = [];
  const seenMounts = new Set<string>();
  const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  for (const line of lines) {
    if (line.startsWith("Filesystem")) {
      continue;
    }
    const parts = line.split(/\s+/);
    if (parts.length < 6) {
      continue;
    }
    const filesystem = parts[0];
    const totalBytes = Number(parts[1]);
    const usedBytes = Number(parts[2]);
    const availableBytes = Number(parts[3]);
    const capacityRaw = parts[4];
    const mountPoint = parts.slice(5).join(" ");

    if (!Number.isFinite(totalBytes) || !Number.isFinite(availableBytes) || seenMounts.has(mountPoint)) {
      continue;
    }
    seenMounts.add(mountPoint);

    const pctMatch = /^(\d+(?:\.\d+)?)%$/.exec(capacityRaw);
    const usePercent = pctMatch
      ? Number(pctMatch[1])
      : (totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0);

    const isRoot = mountPoint === safetyMargins.rootMountPoint;
    const isDataMount = mountPoint === safetyMargins.dataMountPoint;
    const safetyMarginGb = isRoot
      ? safetyMargins.minFreeRootGb
      : (isDataMount ? safetyMargins.minFreeDataDiskGb : 0);
    const freeGb = availableBytes / BYTES_PER_GIB;
    const belowSafetyMargin = safetyMarginGb > 0 && freeGb < safetyMarginGb;

    disks.push({
      mountPoint,
      filesystem,
      totalBytes,
      usedBytes,
      availableBytes,
      usePercent,
      isRoot,
      isDataMount,
      belowSafetyMargin,
      safetyMarginGb,
    });
  }

  return disks;
}

/**
 * Parse `lspci -nn` and `dmesg` / kernel log output for GPU hardware faults
 * (PCI `rev ff` fallen-off-bus and NVRM `Xid` errors such as Xid 79).
 */
export function parseHardwareFaults(
  lspciStdout: string,
  dmesgStdout: string,
  nodeName: string,
): HardwareFaultRecord[] {
  const faults: HardwareFaultRecord[] = [];
  const dedup = new Set<string>();

  for (const rawLine of lspciStdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) { continue; }
    const isNvidia = /nvidia|10de:/i.test(line);
    const hasRevFf = /\(rev\s+ff\)/i.test(line);
    if (isNvidia && hasRevFf) {
      const pciMatch = /^([0-9a-f]{2,4}:[0-9a-f]{2}:[0-9a-f]{2}\.[0-9a-f]|[0-9a-f]{2}:[0-9a-f]{2}\.[0-9a-f])/i
        .exec(line);
      const pciBusId = pciMatch ? normalizePciBusId(pciMatch[1]) : "";
      const key = `rev_ff:${pciBusId}`;
      if (!dedup.has(key)) {
        dedup.add(key);
        faults.push({
          nodeName,
          pciBusId,
          source: "pci_rev_ff",
          xidCode: 79,
          severity: "critical",
          message: `PCI device reports (rev ff) fallen off bus: ${line}`,
        });
      }
    }
  }

  const xidRegex = /NVRM:\s*Xid\s*\(PCI:([0-9a-f:.]+)\):\s*(\d+),\s*(.+)$/i;
  for (const rawLine of dmesgStdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) { continue; }
    const match = xidRegex.exec(line);
    if (match) {
      const pciBusId = normalizePciBusId(match[1]);
      const xidCode = Number(match[2]);
      const detail = match[3].trim();
      const severity = CRITICAL_XID_CODES.has(xidCode) ? "critical" : "warning";
      const key = `xid:${pciBusId}:${xidCode}`;
      if (!dedup.has(key)) {
        dedup.add(key);
        faults.push({
          nodeName,
          pciBusId,
          source: "xid",
          xidCode,
          severity,
          message: `NVRM Xid ${xidCode} on ${pciBusId}: ${detail}`,
        });
      }
    }
  }

  return faults;
}

/**
 * Parse `systemctl list-units --type=service --all --no-legend --no-pager` lines.
 */
export function parseSystemdUnitsOutput(stdout: string): RawSystemdUnit[] {
  const units: RawSystemdUnit[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^●\s*/, "");
    if (!line) { continue; }
    const parts = line.split(/\s+/);
    if (parts.length < 4) { continue; }
    const name = parts[0].replace(/\.service$/i, "");
    const activeState = parts[2];
    const subState = parts[3];
    units.push({ name, activeState, subState });
  }
  return units;
}

/**
 * Audit protected service & container baseline health against configured protectedPatterns.
 */
export function evaluateProtectedServices(
  systemdUnits: RawSystemdUnit[],
  dockerContainers: RawDockerContainer[],
  protectedPatterns: readonly string[],
): ProtectedServiceRecord[] {
  const records: ProtectedServiceRecord[] = [];
  const seen = new Set<string>();

  for (const unit of systemdUnits) {
    const matched = matchProtectedPattern(unit.name, protectedPatterns);
    if (!matched) { continue; }
    const key = `systemd:${unit.name}`;
    if (seen.has(key)) { continue; }
    seen.add(key);

    const healthy = unit.activeState === "active" && (unit.subState === "running" || unit.subState === "exited");
    records.push({
      name: unit.name,
      kind: "systemd",
      status: healthy ? "healthy" : "degraded",
      matchedPattern: matched,
      detail: `${unit.activeState} (${unit.subState})`,
    });
  }

  for (const container of dockerContainers) {
    const matched = matchProtectedPattern(container.name, protectedPatterns);
    if (!matched) { continue; }
    const key = `docker:${container.name}`;
    if (seen.has(key)) { continue; }
    seen.add(key);

    const isRunning = container.state.toLowerCase() === "running" || /^up\b/i.test(container.status);
    records.push({
      name: container.name,
      kind: "docker",
      status: isRunning ? "healthy" : "degraded",
      matchedPattern: matched,
      detail: `${container.image || "container"} (${container.status || container.state})`,
    });
  }

  return records;
}

export interface IdleObservationState {
  pidSignature: string;
  firstIdleAtMs: number;
  lastSeenAtMs: number;
}

/**
 * Stateful tracker for sustained idle/zombie GPU holding
 * (VRAM >= vramThresholdMiB AND GPU util < utilizationThresholdPercent sustained >= sustainedMinutes).
 */
export class IdleHoldingTracker {
  private readonly observations = new Map<string, IdleObservationState>();

  public evaluate(params: {
    nodeName: string;
    gpuIndex: number;
    memoryUsedMb: number;
    utilizationGpuPercent: number;
    pids: number[];
    isProtected: boolean;
    hasFault: boolean;
    config: ResolvedGpuGovernanceConfig["idleDetection"];
    nowMs: number;
  }): { idleWarning: boolean; idleHoldingMinutes: number } {
    const key = `${params.nodeName}#${params.gpuIndex}`;

    const isCandidate =
      !params.hasFault
      && !params.isProtected
      && params.pids.length > 0
      && params.memoryUsedMb >= params.config.vramThresholdMiB
      && params.utilizationGpuPercent < params.config.utilizationThresholdPercent;

    if (!isCandidate) {
      this.observations.delete(key);
      return { idleWarning: false, idleHoldingMinutes: 0 };
    }

    const pidSignature = [...params.pids].sort((a, b) => a - b).join(",");
    const prev = this.observations.get(key);
    if (!prev || prev.pidSignature !== pidSignature) {
      this.observations.set(key, {
        pidSignature,
        firstIdleAtMs: params.nowMs,
        lastSeenAtMs: params.nowMs,
      });
      return { idleWarning: false, idleHoldingMinutes: 0 };
    }

    prev.lastSeenAtMs = params.nowMs;
    const elapsedMinutes = Math.max(0, Math.floor((params.nowMs - prev.firstIdleAtMs) / 60_000));
    const idleWarning = elapsedMinutes >= params.config.sustainedMinutes;
    return { idleWarning, idleHoldingMinutes: elapsedMinutes };
  }

  public clear(): void {
    this.observations.clear();
  }
}

export interface ClassifyNodeTelemetryInput {
  node: NormalizedGpuNodeConfig;
  rawGpus: RawGpuRow[];
  gpuGlobalError?: string;
  computeApps: RawComputeAppRow[];
  procMap: Map<number, RawProcMetadata>;
  dockerContainers: RawDockerContainer[];
  slurmJobs: RawSlurmJob[];
  memInfo: { totalMb: number; availableMb: number };
  disks: NodeDiskRecord[];
  hardwareFaults: HardwareFaultRecord[];
  systemdUnits: RawSystemdUnit[];
  config: ResolvedGpuGovernanceConfig;
  userDisplayNames?: Map<string, string>;
  activeLeases?: GpuLeaseRecord[];
  idleTracker?: IdleHoldingTracker;
  nowMs?: number;
}

function findMatchingDockerContainer(
  containerId: string,
  containers: RawDockerContainer[],
): RawDockerContainer | undefined {
  const lower = containerId.toLowerCase();
  return containers.find((c) => {
    const cid = c.id.toLowerCase();
    return cid === lower || cid.startsWith(lower) || lower.startsWith(cid.slice(0, 12));
  });
}

/**
 * Classify compute processes and GPU cards into the 4 explicit ownership classes
 * (`slurm_job`, `docker_container`, `host_process`, `hardware_fault`) + `idle`.
 */
export function classifyNodeTelemetry(input: ClassifyNodeTelemetryInput): NodeTelemetryRecord {
  const nowMs = input.nowMs ?? Date.now();
  const collectedAt = new Date(nowMs).toISOString();
  const displayNames = input.userDisplayNames ?? new Map<string, string>();
  const slurmJobById = new Map<string, RawSlurmJob>();
  for (const job of input.slurmJobs) {
    slurmJobById.set(job.jobId, job);
  }

  const faults = [...input.hardwareFaults];
  if (input.gpuGlobalError) {
    faults.push({
      nodeName: input.node.name,
      pciBusId: "",
      source: "nvidia_smi_error",
      xidCode: 0,
      severity: "critical",
      message: input.gpuGlobalError,
    });
  }

  const criticalFaultByPci = new Map<string, HardwareFaultRecord>();
  for (const fault of faults) {
    if (fault.severity === "critical" && fault.pciBusId) {
      criticalFaultByPci.set(normalizePciBusId(fault.pciBusId), fault);
    }
  }

  const appsByGpuUuid = new Map<string, RawComputeAppRow[]>();
  for (const app of input.computeApps) {
    const list = appsByGpuUuid.get(app.gpuUuid) ?? [];
    list.push(app);
    appsByGpuUuid.set(app.gpuUuid, list);
  }

  const leasesForNode = (input.activeLeases ?? []).filter(
    (l) => l.nodeName === input.node.name && (l.status === "active" || l.status === "releasing"),
  );

  const gpus: GpuDeviceRecord[] = [];
  const seenPci = new Set<string>();

  for (const raw of input.rawGpus) {
    const normPci = raw.pciBusId ? normalizePciBusId(raw.pciBusId) : "";
    if (normPci) {
      seenPci.add(normPci);
    }

    const pciFault = normPci ? criticalFaultByPci.get(normPci) : undefined;
    const isFaulted = raw.hasError || Boolean(pciFault);
    const faultReason = raw.hasError
      ? raw.errorMessage
      : (pciFault ? pciFault.message : "");

    const rawApps = appsByGpuUuid.get(raw.uuid) ?? [];
    const processes: GpuProcessRecord[] = rawApps.map((app) => {
      const proc = input.procMap.get(app.pid);
      const cgroup = proc?.cgroup ?? "";
      const slurmJobId = extractSlurmJobFromCgroup(cgroup);
      const dockerContainerId = slurmJobId ? undefined : extractDockerContainerIdFromCgroup(cgroup);

      let ownershipClass: GpuProcessOwnershipClass = "host_process";
      let slurmPartition = "";
      let containerId = "";
      let containerName = "";
      let containerImage = "";
      let inferredOwner = "";
      let username = proc?.username || "";
      let protectedPattern = "";

      if (slurmJobId) {
        ownershipClass = "slurm_job";
        const job = slurmJobById.get(slurmJobId);
        if (job) {
          username = job.username || username;
          slurmPartition = job.partition;
        }
        inferredOwner = username;
      } else if (dockerContainerId) {
        ownershipClass = "docker_container";
        containerId = dockerContainerId;
        const container = findMatchingDockerContainer(dockerContainerId, input.dockerContainers);
        if (container) {
          containerName = container.name;
          containerImage = container.image;
          inferredOwner = container.inferredOwner;
          protectedPattern = matchProtectedPattern(container.name, input.config.protectedPatterns) ?? "";
        } else {
          containerName = `/docker-${dockerContainerId.slice(0, 12)}`;
          inferredOwner = username || "docker";
        }
        if (!username || (username === "root" && inferredOwner && inferredOwner !== "root")) {
          username = inferredOwner;
        }
      } else {
        ownershipClass = "host_process";
        inferredOwner = username || (proc && proc.uid >= 0 ? `uid:${proc.uid}` : "unknown");
      }

      if (!protectedPattern) {
        const cmdMatch = matchProtectedPattern(proc?.command || app.processName, input.config.protectedPatterns);
        if (cmdMatch) {
          protectedPattern = cmdMatch;
        }
      }

      const displayName = displayNames.get(username) || displayNames.get(inferredOwner) || "";
      return {
        pid: app.pid,
        uid: proc?.uid ?? 0,
        username: username || inferredOwner,
        displayName,
        command: proc?.command || app.processName,
        usedMemoryMb: app.usedMemoryMb,
        ownershipClass,
        slurmJobId: slurmJobId ?? "",
        slurmPartition,
        containerId,
        containerName,
        containerImage,
        inferredOwner,
        isProtected: Boolean(protectedPattern),
        protectedPattern,
      };
    });

    // Determine GPU-level ownership class by priority:
    // hardware_fault > docker_container / slurm_job / host_process (highest VRAM consumer) > idle
    let ownershipClass: GpuOwnershipClass = "idle";
    let primaryProc: GpuProcessRecord | undefined;

    if (isFaulted) {
      ownershipClass = "hardware_fault";
    } else if (processes.length > 0) {
      primaryProc = [...processes].sort((a, b) => b.usedMemoryMb - a.usedMemoryMb)[0];
      ownershipClass = primaryProc.ownershipClass;
    }

    const isProtected = processes.some((p) => p.isProtected);
    const ownerUser = primaryProc ? (primaryProc.username || primaryProc.inferredOwner) : "";
    const ownerDisplayName = primaryProc?.displayName || (ownerUser ? (displayNames.get(ownerUser) ?? "") : "");

    const idleEval = input.idleTracker
      ? input.idleTracker.evaluate({
        nodeName: input.node.name,
        gpuIndex: raw.index,
        memoryUsedMb: raw.memoryUsedMb,
        utilizationGpuPercent: raw.utilizationGpuPercent,
        pids: processes.map((p) => p.pid),
        isProtected,
        hasFault: isFaulted,
        config: input.config.idleDetection,
        nowMs,
      })
      : {
        idleWarning: false,
        idleHoldingMinutes: 0,
      };

    const lease = leasesForNode.find((l) => l.gpuIndices.includes(raw.index));
    const memoryFreeMb = Math.max(0, raw.memoryTotalMb - raw.memoryUsedMb);

    gpus.push({
      index: raw.index,
      uuid: raw.uuid,
      name: raw.name,
      pciBusId: normPci,
      memoryUsedMb: raw.memoryUsedMb,
      memoryTotalMb: raw.memoryTotalMb,
      memoryFreeMb,
      utilizationGpuPercent: raw.utilizationGpuPercent,
      utilizationMemoryPercent: raw.utilizationMemoryPercent,
      temperatureC: raw.temperatureC,
      powerDrawW: raw.powerDrawW,
      powerLimitW: raw.powerLimitW,
      ownershipClass,
      ownerUser,
      ownerDisplayName,
      slurmJobId: primaryProc?.slurmJobId ?? "",
      slurmPartition: primaryProc?.slurmPartition ?? "",
      containerName: primaryProc?.containerName ?? "",
      containerImage: primaryProc?.containerImage ?? "",
      isProtected,
      idleWarning: idleEval.idleWarning,
      idleHoldingMinutes: idleEval.idleHoldingMinutes,
      faultReason,
      activeLeaseId: lease?.leaseId ?? "",
      activeLeaseUser: lease?.requesterUserId ?? "",
      processes,
    });
  }

  // Synthesize faulted GPU entries for fallen-off-bus PCI devices invisible to nvidia-smi
  for (const fault of faults) {
    if (fault.source === "pci_rev_ff" && fault.pciBusId && !seenPci.has(normalizePciBusId(fault.pciBusId))) {
      const nextIndex = gpus.length > 0 ? Math.max(...gpus.map((g) => g.index)) + 1 : 0;
      gpus.push({
        index: nextIndex,
        uuid: `FAULT-PCI-${fault.pciBusId}`,
        name: "NVIDIA GPU (Fallen Off Bus)",
        pciBusId: normalizePciBusId(fault.pciBusId),
        memoryUsedMb: 0,
        memoryTotalMb: 0,
        memoryFreeMb: 0,
        utilizationGpuPercent: 0,
        utilizationMemoryPercent: 0,
        temperatureC: 0,
        powerDrawW: 0,
        powerLimitW: 0,
        ownershipClass: "hardware_fault",
        ownerUser: "",
        ownerDisplayName: "",
        slurmJobId: "",
        slurmPartition: "",
        containerName: "",
        containerImage: "",
        isProtected: false,
        idleWarning: false,
        idleHoldingMinutes: 0,
        faultReason: fault.message,
        activeLeaseId: "",
        activeLeaseUser: "",
        processes: [],
      });
    }
  }

  const protectedServices = evaluateProtectedServices(
    input.systemdUnits,
    input.dockerContainers,
    input.config.protectedPatterns,
  );

  const hostRamBelowMargin =
    input.memInfo.totalMb > 0
    && input.memInfo.availableMb < input.config.safetyMargins.minFreeHostRamGb * 1024;

  return {
    nodeName: input.node.name,
    host: input.node.host,
    partition: input.node.partition,
    costWeight: input.node.costWeight,
    reachable: true,
    errorMessage: "",
    collectedAt,
    hostRamTotalMb: input.memInfo.totalMb,
    hostRamAvailableMb: input.memInfo.availableMb,
    hostRamBelowMargin,
    disks: input.disks,
    gpus,
    hardwareFaults: faults,
    protectedServices,
  };
}

export function summarizeClusterTelemetry(
  nodes: NodeTelemetryRecord[],
  leases: GpuLeaseRecord[] = [],
): GpuTelemetrySummaryRecord {
  let reachableNodes = 0;
  let totalGpus = 0;
  let idleGpus = 0;
  let slurmGpus = 0;
  let dockerGpus = 0;
  let hostGpus = 0;
  let faultedGpus = 0;
  let idleWarningGpus = 0;

  for (const node of nodes) {
    if (node.reachable) {
      reachableNodes += 1;
    }
    for (const gpu of node.gpus) {
      totalGpus += 1;
      if (gpu.ownershipClass === "idle") { idleGpus += 1; }
      else if (gpu.ownershipClass === "slurm_job") { slurmGpus += 1; }
      else if (gpu.ownershipClass === "docker_container") { dockerGpus += 1; }
      else if (gpu.ownershipClass === "host_process") { hostGpus += 1; }
      else if (gpu.ownershipClass === "hardware_fault") { faultedGpus += 1; }
      if (gpu.idleWarning) { idleWarningGpus += 1; }
    }
  }

  const activeLeases = leases.filter((l) => l.status === "active" || l.status === "releasing").length;
  const queuedLeases = leases.filter((l) => l.status === "queued").length;

  return {
    totalNodes: nodes.length,
    reachableNodes,
    totalGpus,
    idleGpus,
    slurmGpus,
    dockerGpus,
    hostGpus,
    faultedGpus,
    idleWarningGpus,
    activeLeases,
    queuedLeases,
  };
}

const SECTION_DELIM = "===SCOW_GPU_SECTION:";

/**
 * Build read-only shell probe script that collects all telemetry sections in a single SSH round-trip.
 * Strictly read-only: never kills, stops, or mutates any process or container.
 */
export function buildNodeTelemetryProbeCommand(
  safetyMargins: ResolvedGpuGovernanceConfig["safetyMargins"],
): CommandSpec {
  const safeRoot = safetyMargins.rootMountPoint.replace(/[^a-zA-Z0-9._/-]/g, "") || "/";
  const safeData = safetyMargins.dataMountPoint.replace(/[^a-zA-Z0-9._/-]/g, "") || "/mnt/storage";

  const script = [
    `echo "${SECTION_DELIM}NVIDIA_GPU==="`,
    "nvidia-smi --query-gpu=index,uuid,name,pci.bus_id,memory.used,memory.total,"
      + "utilization.gpu,utilization.memory,temperature.gpu,power.draw,power.limit "
      + "--format=csv,noheader,nounits 2>&1 || true",
    `echo "${SECTION_DELIM}NVIDIA_APPS==="`,
    "APPS=$(nvidia-smi --query-compute-apps=gpu_uuid,pid,process_name,used_gpu_memory "
      + "--format=csv,noheader,nounits 2>/dev/null || true)",
    "printf '%s\\n' \"$APPS\"",
    `echo "${SECTION_DELIM}PROC_INFO==="`,
    "PIDS=$(printf '%s\\n' \"$APPS\" | awk -F',' '{gsub(/ /, \"\", $2); if ($2 ~ /^[0-9]+$/) print $2}' | sort -u)",
    "for p in $PIDS; do "
      + "if [ -r \"/proc/$p/cgroup\" ]; then "
      + "UID_VAL=$(ps -o uid= -p \"$p\" 2>/dev/null | tr -d ' '); "
      + "USER_VAL=$(ps -o user= -p \"$p\" 2>/dev/null | tr -d ' '); "
      + "CMD_VAL=$(ps -o args= -p \"$p\" 2>/dev/null | tr '\\t\\n' '  '); "
      + "printf 'PID=%s\\tUID=%s\\tUSER=%s\\tCMD=%s\\n' \"$p\" \"$UID_VAL\" \"$USER_VAL\" \"$CMD_VAL\"; "
      + "echo 'CGROUP_BEGIN'; cat \"/proc/$p/cgroup\" 2>/dev/null || true; echo 'CGROUP_END'; "
      + "fi; done",
    `echo "${SECTION_DELIM}DOCKER==="`,
    "if command -v docker >/dev/null 2>&1; then "
      + "IDS=$(docker ps -aq 2>/dev/null || true); "
      + "if [ -n \"$IDS\" ]; then docker inspect $IDS 2>/dev/null "
      + "|| docker ps -a --format '{{json .}}' 2>/dev/null || true; fi; fi",
    `echo "${SECTION_DELIM}SLURM==="`,
    "if command -v squeue >/dev/null 2>&1; then squeue -h -o '%i|%u|%P|%T|%N|%b' 2>/dev/null || true; fi",
    `echo "${SECTION_DELIM}MEMINFO==="`,
    "cat /proc/meminfo 2>/dev/null || true",
    `echo "${SECTION_DELIM}DF==="`,
    `df -P -B1 '${safeRoot}' '${safeData}' 2>/dev/null || df -P -B1 '${safeRoot}' 2>/dev/null || true`,
    `echo "${SECTION_DELIM}LSPCI==="`,
    "lspci -nn 2>/dev/null | grep -iE 'nvidia|10de:' || true",
    `echo "${SECTION_DELIM}DMESG==="`,
    "(dmesg -T 2>/dev/null || dmesg 2>/dev/null || true) | grep -i 'NVRM: Xid' | tail -n 50 || true",
    `echo "${SECTION_DELIM}SYSTEMD==="`,
    "if command -v systemctl >/dev/null 2>&1; then "
      + "systemctl list-units --type=service --all --no-legend --no-pager 2>/dev/null || true; fi",
  ].join("\n");

  return { cmd: "bash", args: ["-lc", script]};
}

export function splitTelemetrySections(stdout: string): Record<string, string> {
  const sections: Record<string, string> = {};
  let currentName: string | undefined;
  let buffer: string[] = [];

  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith(SECTION_DELIM) && line.endsWith("===")) {
      if (currentName) {
        sections[currentName] = buffer.join("\n");
      }
      currentName = line.slice(SECTION_DELIM.length, -3);
      buffer = [];
    } else if (currentName) {
      buffer.push(line);
    }
  }
  if (currentName) {
    sections[currentName] = buffer.join("\n");
  }
  return sections;
}

export async function collectNodeTelemetryWithRunner(params: {
  node: NormalizedGpuNodeConfig;
  runner: RemoteCommandRunner;
  config: ResolvedGpuGovernanceConfig;
  userDisplayNames?: Map<string, string>;
  activeLeases?: GpuLeaseRecord[];
  idleTracker?: IdleHoldingTracker;
  nowMs?: number;
}): Promise<NodeTelemetryRecord> {
  const nowMs = params.nowMs ?? Date.now();
  const cmdSpec = buildNodeTelemetryProbeCommand(params.config.safetyMargins);

  let res: CommandResult;
  try {
    res = await params.runner(cmdSpec, false);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      nodeName: params.node.name,
      host: params.node.host,
      partition: params.node.partition,
      costWeight: params.node.costWeight,
      reachable: false,
      errorMessage: msg,
      collectedAt: new Date(nowMs).toISOString(),
      hostRamTotalMb: 0,
      hostRamAvailableMb: 0,
      hostRamBelowMargin: false,
      disks: [],
      gpus: [],
      hardwareFaults: [],
      protectedServices: [],
    };
  }

  const sections = splitTelemetrySections(res.stdout);
  const { gpus: rawGpus, globalError } = parseNvidiaSmiGpuCsv(sections.NVIDIA_GPU ?? "");
  const computeApps = parseNvidiaSmiComputeAppsCsv(sections.NVIDIA_APPS ?? "");
  const procMap = parseProcInfoOutput(sections.PROC_INFO ?? "");
  const dockerContainers = parseDockerContainersOutput(sections.DOCKER ?? "");
  const slurmJobs = parseSlurmQueueOutput(sections.SLURM ?? "");
  const memInfo = parseMemInfo(sections.MEMINFO ?? "");
  const disks = parseDiskHeadroom(sections.DF ?? "", params.config.safetyMargins);
  const hardwareFaults = parseHardwareFaults(
    sections.LSPCI ?? "",
    sections.DMESG ?? "",
    params.node.name,
  );
  const systemdUnits = parseSystemdUnitsOutput(sections.SYSTEMD ?? "");

  return classifyNodeTelemetry({
    node: params.node,
    rawGpus,
    gpuGlobalError: globalError,
    computeApps,
    procMap,
    dockerContainers,
    slurmJobs,
    memInfo,
    disks,
    hardwareFaults,
    systemdUnits,
    config: params.config,
    userDisplayNames: params.userDisplayNames,
    activeLeases: params.activeLeases,
    idleTracker: params.idleTracker,
    nowMs,
  });
}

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

import { normalizeMountPoint, SharedStorageConfigSchema } from "@scow/config/build/sharedStorage";
import { loggedExec } from "@scow/lib-ssh";
import {
  DiskQuotaInfo,
  GetSharedStorageInfoResponse,
  MountPointUsage,
  PublicPoolStatus,
  ScratchPolicyStatus,
  SharedCacheStatus,
} from "@scow/protos/build/portal/storage";
import { NodeSSH } from "node-ssh";
import { Logger } from "ts-log";

const KIB = 1024;
const MAX_SAMPLE_ITEMS = 20;

export interface ParsedDfEntry {
  filesystem: string;
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  usagePercent: number;
  mountedOn: string;
}

export interface ParsedDirectoryStatus {
  exists: boolean;
  itemCount: number;
  sampleItems: string[];
}

/**
 * Parse POSIX `df -P -B1 -- <path>` stdout.
 */
export function parseDfBytesOutput(stdout: string): ParsedDfEntry | undefined {
  const rawLines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (rawLines.length < 2) {
    return undefined;
  }

  // Skip header line
  const dataLines = rawLines.slice(1);
  // Handle rare wrapped filesystem line even though -P normally prevents wrapping
  let combined = dataLines[0];
  if (combined.split(/\s+/).length === 1 && dataLines.length > 1) {
    combined = `${combined} ${dataLines[1]}`;
  }

  const parts = combined.split(/\s+/);
  if (parts.length < 6) {
    return undefined;
  }

  const filesystem = parts[0];
  const totalBytes = Number(parts[1]);
  const usedBytes = Number(parts[2]);
  const availableBytes = Number(parts[3]);
  const capacityRaw = parts[4];
  const mountedOn = parts.slice(5).join(" ");

  if (!Number.isFinite(totalBytes) || !Number.isFinite(usedBytes) || !Number.isFinite(availableBytes)) {
    return undefined;
  }
  if (totalBytes < 0 || usedBytes < 0 || availableBytes < 0) {
    return undefined;
  }

  let usagePercent = 0;
  const pctMatch = /^(\d+(?:\.\d+)?)%$/.exec(capacityRaw);
  if (pctMatch) {
    usagePercent = Number(pctMatch[1]);
  } else if (totalBytes > 0) {
    usagePercent = Math.round((usedBytes / totalBytes) * 1000) / 10;
  }

  return {
    filesystem,
    totalBytes,
    usedBytes,
    availableBytes,
    usagePercent,
    mountedOn,
  };
}

/**
 * Format grace period token from `quota -u -p` (Unix epoch / 0 / negative) or human-readable `quota -u`.
 */
export function formatGracePeriod(raw: string, nowEpochSeconds: number = Math.floor(Date.now() / 1000)): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "0" || trimmed === "-") {
    return "";
  }

  if (/^-?\d+$/.test(trimmed)) {
    const val = Number(trimmed);
    if (val <= 0) {
      return "expired";
    }
    // Unix epoch timestamp produced by `quota -p`
    if (val > 1_000_000_000) {
      const remaining = val - nowEpochSeconds;
      if (remaining <= 0) {
        return "expired";
      }
      if (remaining >= 86400) {
        const days = Math.floor(remaining / 86400);
        const hours = Math.floor((remaining % 86400) / 3600);
        return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
      }
      if (remaining >= 3600) {
        const hours = Math.floor(remaining / 3600);
        const mins = Math.floor((remaining % 3600) / 60);
        return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
      }
      return `${Math.max(1, Math.ceil(remaining / 60))}m`;
    }
    return trimmed;
  }

  return trimmed;
}

function parseNumericQuotaField(token: string): { value: number; over: boolean } | undefined {
  const over = token.endsWith("*");
  const cleaned = over ? token.slice(0, -1) : token;
  if (!/^\d+$/.test(cleaned)) {
    return undefined;
  }
  const value = Number(cleaned);
  if (!Number.isFinite(value)) {
    return undefined;
  }
  return { value, over };
}

/**
 * Parse Linux `quota -u -p -w <user>` / `quota -u -p <user>` / `quota -u <user>` output.
 * Handles both wrapped and unwrapped filesystem lines and both raw-grace (-p) and standard output.
 */
export function parseQuotaOutput(
  stdout: string,
  nowEpochSeconds: number = Math.floor(Date.now() / 1000),
): DiskQuotaInfo[] {
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const results: DiskQuotaInfo[] = [];
  let inTable = false;
  let pendingFs: string | undefined;

  for (const line of lines) {
    if (line.startsWith("Disk quotas for user")) {
      if (line.endsWith(": none")) {
        return [];
      }
      continue;
    }

    if (line.startsWith("Filesystem") && line.includes("blocks")) {
      inTable = true;
      pendingFs = undefined;
      continue;
    }

    if (!inTable) {
      continue;
    }

    const parts = line.split(/\s+/);
    let tokens: string[];

    if (parts.length === 1) {
      // Wrapped filesystem path; numeric columns follow on the next line
      pendingFs = parts[0];
      continue;
    }

    if (pendingFs) {
      tokens = [pendingFs, ...parts];
      pendingFs = undefined;
    } else {
      tokens = parts;
    }

    // Standard formats:
    // 9 cols (-p): fs blocks softB hardB graceB files softF hardF graceF
    // 7 cols (no -p, no grace): fs blocks softB hardB files softF hardF
    // 8 cols (no -p, one grace): either block grace or file grace present
    if (tokens.length < 7 || tokens.length > 9) {
      continue;
    }

    const filesystem = tokens[0];
    const blocks = parseNumericQuotaField(tokens[1]);
    const softBlocks = parseNumericQuotaField(tokens[2]);
    const hardBlocks = parseNumericQuotaField(tokens[3]);
    if (!blocks || !softBlocks || !hardBlocks) {
      continue;
    }

    let blockGraceRaw = "";
    let filesIdx = 4;
    let fileGraceRaw = "";

    if (tokens.length === 9) {
      blockGraceRaw = tokens[4];
      filesIdx = 5;
      fileGraceRaw = tokens[8];
    } else if (tokens.length === 8) {
      // Determine whether token[4] is block grace or files count
      if (blocks.over || !parseNumericQuotaField(tokens[4])) {
        blockGraceRaw = tokens[4];
        filesIdx = 5;
      } else {
        filesIdx = 4;
        fileGraceRaw = tokens[7];
      }
    }

    const files = parseNumericQuotaField(tokens[filesIdx]);
    const softFiles = parseNumericQuotaField(tokens[filesIdx + 1]);
    const hardFiles = parseNumericQuotaField(tokens[filesIdx + 2]);
    if (!files || !softFiles || !hardFiles) {
      continue;
    }

    const usedBytes = blocks.value * KIB;
    const softLimitBytes = softBlocks.value * KIB;
    const hardLimitBytes = hardBlocks.value * KIB;

    const overSoftLimit =
      blocks.over
      || files.over
      || (softLimitBytes > 0 && usedBytes > softLimitBytes)
      || (softFiles.value > 0 && files.value > softFiles.value);

    results.push({
      filesystem,
      usedBytes,
      softLimitBytes,
      hardLimitBytes,
      gracePeriod: formatGracePeriod(blockGraceRaw, nowEpochSeconds),
      inodesUsed: files.value,
      inodesSoftLimit: softFiles.value,
      inodesHardLimit: hardFiles.value,
      inodesGracePeriod: formatGracePeriod(fileGraceRaw, nowEpochSeconds),
      overSoftLimit,
    });
  }

  return results;
}

/**
 * Parse output of fast non-recursive `ls -1A -- <path>`.
 */
export function parseDirectoryListing(
  stdout: string,
  stderr: string,
  exitCode: number | null,
  maxSampleItems: number = MAX_SAMPLE_ITEMS,
): ParsedDirectoryStatus {
  if (exitCode === 0) {
    const entries = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    const visibleEntries = entries.filter((name) => !name.startsWith("."));
    return {
      exists: true,
      itemCount: entries.length,
      sampleItems: visibleEntries.slice(0, maxSampleItems),
    };
  }

  if (/permission denied/i.test(stderr)) {
    return {
      exists: true,
      itemCount: -1,
      sampleItems: [],
    };
  }

  return {
    exists: false,
    itemCount: -1,
    sampleItems: [],
  };
}

async function queryUserQuota(
  ssh: NodeSSH,
  userId: string,
  logger: Logger,
): Promise<{ available: boolean; quotas: DiskQuotaInfo[] }> {
  let resp = await loggedExec(ssh, logger, false, "quota", ["-u", "-p", "-w", userId]);

  // Fallback if quota implementation does not support -w
  if (resp.code !== 0 && resp.stdout.trim() === "" && /invalid option|unrecognized option|usage:/i.test(resp.stderr)) {
    resp = await loggedExec(ssh, logger, false, "quota", ["-u", "-p", userId]);
  }

  const commandMissing = resp.code === 127 || /command not found|not found/i.test(resp.stderr);
  if (commandMissing) {
    return { available: false, quotas: []};
  }

  const quotas = parseQuotaOutput(resp.stdout);
  const hasQuotaOutput = quotas.length > 0 || resp.stdout.includes("Disk quotas for user");

  return {
    available: hasQuotaOutput,
    quotas,
  };
}

async function queryDfPath(
  ssh: NodeSSH,
  path: string,
  cache: Map<string, ParsedDfEntry | undefined>,
  logger: Logger,
): Promise<ParsedDfEntry | undefined> {
  if (cache.has(path)) {
    return cache.get(path);
  }
  const resp = await loggedExec(ssh, logger, false, "df", ["-P", "-B1", "--", path]);
  const parsed = resp.code === 0 ? parseDfBytesOutput(resp.stdout) : undefined;
  cache.set(path, parsed);
  return parsed;
}

async function queryDirectoryPath(
  ssh: NodeSSH,
  path: string,
  cache: Map<string, ParsedDirectoryStatus>,
  logger: Logger,
): Promise<ParsedDirectoryStatus> {
  const cached = cache.get(path);
  if (cached) {
    return cached;
  }
  const resp = await loggedExec(ssh, logger, false, "ls", ["-1A", "--", path]);
  const parsed = parseDirectoryListing(resp.stdout, resp.stderr, resp.code);
  cache.set(path, parsed);
  return parsed;
}

/**
 * Query storage quota, disk headroom, and shared cache / public pool status on a login node.
 * Strictly uses fast O(1) / top-level commands (quota, df -P -B1, ls -1A); never runs recursive du.
 */
export async function querySharedStorageOverSsh(
  ssh: NodeSSH,
  userId: string,
  config: SharedStorageConfigSchema,
  logger: Logger,
): Promise<GetSharedStorageInfoResponse> {
  const dfCache = new Map<string, ParsedDfEntry | undefined>();
  const dirCache = new Map<string, ParsedDirectoryStatus>();

  const { available: quotaAvailable, quotas: userQuotas } = await queryUserQuota(ssh, userId, logger);

  const mountPoints: MountPointUsage[] = [];
  for (const rawMp of config.mountPoints) {
    const mp = normalizeMountPoint(rawMp);
    const df = await queryDfPath(ssh, mp.path, dfCache, logger);
    mountPoints.push({
      name: mp.name,
      path: mp.path,
      description: mp.description,
      available: Boolean(df),
      filesystem: df?.filesystem ?? "",
      totalBytes: df?.totalBytes ?? 0,
      usedBytes: df?.usedBytes ?? 0,
      availableBytes: df?.availableBytes ?? 0,
      usagePercent: df?.usagePercent ?? 0,
    });
  }

  const sharedCaches: SharedCacheStatus[] = [];
  for (const entry of config.sharedCaches) {
    const status = await queryDirectoryPath(ssh, entry.path, dirCache, logger);
    sharedCaches.push({
      name: entry.name,
      path: entry.path,
      envVar: entry.envVar,
      description: entry.description ?? "",
      quotaFree: entry.quotaFree,
      linkMode: entry.linkMode ?? "",
      extraEnvVars: entry.extraEnvVars ?? {},
      exists: status.exists,
      itemCount: status.itemCount,
    });
  }

  const publicPools: PublicPoolStatus[] = [];
  for (const entry of config.publicPools) {
    const status = await queryDirectoryPath(ssh, entry.path, dirCache, logger);
    publicPools.push({
      name: entry.name,
      path: entry.path,
      description: entry.description ?? "",
      usageHint: entry.usageHint ?? "",
      category: entry.category ?? "other",
      exists: status.exists,
      itemCount: status.itemCount,
      sampleItems: status.sampleItems,
    });
  }

  let scratch: ScratchPolicyStatus | undefined;
  if (config.scratch) {
    const scratchDir = await loggedExec(ssh, logger, false, "test", ["-d", config.scratch.path]);
    const exists = scratchDir.code === 0;
    const df = exists ? await queryDfPath(ssh, config.scratch.path, dfCache, logger) : undefined;
    scratch = {
      path: config.scratch.path,
      retentionDays: config.scratch.retentionDays,
      description: config.scratch.description ?? "",
      exists,
      available: Boolean(df),
      totalBytes: df?.totalBytes ?? 0,
      usedBytes: df?.usedBytes ?? 0,
      availableBytes: df?.availableBytes ?? 0,
      usagePercent: df?.usagePercent ?? 0,
    };
  }

  return {
    enabled: true,
    quotaAvailable,
    userQuotas,
    mountPoints,
    sharedCaches,
    publicPools,
    scratch,
  };
}

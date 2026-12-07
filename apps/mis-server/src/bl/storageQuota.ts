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

import { ServiceError } from "@ddadaal/tsgrpc-common";
import { Logger } from "@ddadaal/tsgrpc-server";
import { Status } from "@grpc/grpc-js/build/src/constants";
import { MySqlDriver, SqlEntityManager } from "@mikro-orm/mysql";
import { getLoginNode, getSortedClusterIds } from "@scow/config/build/cluster";
import { MisConfigSchema } from "@scow/config/build/mis";
import { constructCommand, KeyPair, loggedExec, sshConnect } from "@scow/lib-ssh";
import { ChangeStorageQuotaMode } from "@scow/protos/build/server/admin";
import { getActivatedClusters } from "src/bl/clustersUtils";
import { rootKeyPair } from "src/config/env";
import { misConfig } from "src/config/mis";
import { StorageQuota } from "src/entities/StorageQuota";
import { User } from "src/entities/User";

export const USERNAME_REGEX = /^[a-z][a-z0-9_-]{1,31}$/;
export const SAFE_ABS_PATH_REGEX = /^\/[a-zA-Z0-9._/-]*$/;
export const MAX_QUOTA_GB = 4096;
export const MAX_UID_EXCLUSIVE = 60000;
export const MAX_INODE_LIMIT = 100_000_000;
export const KIB_PER_GB = 1024 * 1024;
export const BYTES_PER_KIB = 1024;

export interface ResolvedStorageQuotaConfig {
  enabled: boolean;
  mountPoint: string;
  clusterId?: string;
  minUid: number;
  defaultSoftGb: number;
  defaultHardGb: number;
  defaultInodeSoft: number;
  defaultInodeHard: number;
  setQuotaCommand?: string;
  syncDefaultsCommand?: string;
}

export interface CommandSpec {
  cmd: string;
  args: string[];
}

export interface CommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export type RemoteCommandRunner = (spec: CommandSpec, throwIfFailed?: boolean) => Promise<CommandResult>;

export interface PasswdEntry {
  username: string;
  uid: number;
  gid: number;
  gecos: string;
  homeDir: string;
  shell: string;
}

export interface RepquotaEntry {
  user: string;
  blockStatus: string;
  fileStatus: string;
  blockUsedKb: number;
  blockSoftKb: number;
  blockHardKb: number;
  blockGrace: string;
  fileUsed: number;
  fileSoft: number;
  fileHard: number;
  fileGrace: string;
}

export interface DiskUsage {
  filesystem: string;
  mountPoint: string;
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  usePercent: number;
}

export type QuotaHealthStatus = "ok" | "grace" | "over" | "unlimited";

export interface UserStorageQuota {
  username: string;
  name: string;
  uid: number;
  usedBytes: number;
  usedGb: number;
  softGb: number;
  hardGb: number;
  inodeUsed: number;
  inodeSoft: number;
  inodeHard: number;
  blockStatus: string;
  fileStatus: string;
  blockGrace: string;
  fileGrace: string;
  status: QuotaHealthStatus;
}

export interface ListStorageQuotasResult {
  cluster: string;
  mountPoint: string;
  minUid: number;
  defaultSoftGb: number;
  defaultHardGb: number;
  defaultInodeSoft: number;
  defaultInodeHard: number;
  disks: DiskUsage[];
  users: UserStorageQuota[];
}

export interface SyncDefaultQuotasResult {
  syncedCount: number;
  syncedUsers: string[];
  output: string;
}

export type StorageQuotaErrorCode =
  | "INVALID_USERNAME"
  | "INVALID_UID"
  | "INVALID_QUOTA"
  | "INVALID_INODE"
  | "INVALID_PATH";

export class StorageQuotaValidationError extends Error {
  constructor(public readonly code: StorageQuotaErrorCode, message: string) {
    super(message);
    this.name = "StorageQuotaValidationError";
  }
}

export function resolveStorageQuotaConfig(
  rawConfig?: MisConfigSchema["storageQuota"],
): ResolvedStorageQuotaConfig {
  const cfg = rawConfig ?? misConfig.storageQuota;
  return {
    enabled: cfg?.enabled ?? false,
    mountPoint: cfg?.mountPoint ?? "/mnt/storage",
    clusterId: cfg?.clusterId,
    minUid: cfg?.minUid ?? 2000,
    defaultSoftGb: cfg?.defaultSoftGb ?? 80,
    defaultHardGb: cfg?.defaultHardGb ?? 120,
    defaultInodeSoft: cfg?.defaultInodeSoft ?? 300000,
    defaultInodeHard: cfg?.defaultInodeHard ?? 500000,
    setQuotaCommand: cfg?.setQuotaCommand !== undefined ? cfg.setQuotaCommand : "/usr/local/bin/lab-set-quota",
    syncDefaultsCommand: cfg?.syncDefaultsCommand !== undefined
      ? cfg.syncDefaultsCommand
      : "/usr/local/bin/lab-quota-sync",
  };
}

export function validateUsername(username: string): void {
  if (typeof username !== "string" || !USERNAME_REGEX.test(username)) {
    throw new StorageQuotaValidationError(
      "INVALID_USERNAME",
      `Invalid username "${username}": must match ${USERNAME_REGEX.source}`,
    );
  }
}

export function validateUid(uid: number, minUid: number): void {
  if (!Number.isInteger(uid) || uid < minUid || uid >= MAX_UID_EXCLUSIVE) {
    throw new StorageQuotaValidationError(
      "INVALID_UID",
      `UID ${uid} is outside the allowed range [${minUid}, ${MAX_UID_EXCLUSIVE})`,
    );
  }
}

export function validateSafePath(path: string, label: string): void {
  if (
    typeof path !== "string" ||
    !SAFE_ABS_PATH_REGEX.test(path) ||
    path.split("/").includes("..")
  ) {
    throw new StorageQuotaValidationError(
      "INVALID_PATH",
      `Invalid ${label} "${path}": must be a clean absolute path without path traversal`,
    );
  }
}

export function validateBlockLimits(softGb: number, hardGb: number): void {
  if (
    !Number.isInteger(softGb) ||
    !Number.isInteger(hardGb) ||
    softGb < 0 ||
    hardGb < 0 ||
    softGb > MAX_QUOTA_GB ||
    hardGb > MAX_QUOTA_GB
  ) {
    throw new StorageQuotaValidationError(
      "INVALID_QUOTA",
      `Block limits softGb=${softGb}, hardGb=${hardGb} must be integers between 0 and ${MAX_QUOTA_GB}`,
    );
  }

  const isUnlimited = softGb === 0 && hardGb === 0;
  const isValidBounded = softGb > 0 && hardGb >= softGb;

  if (!isUnlimited && !isValidBounded) {
    throw new StorageQuotaValidationError(
      "INVALID_QUOTA",
      `Invalid block limits softGb=${softGb}, hardGb=${hardGb}: must be (0, 0) or satisfy hardGb >= softGb > 0`,
    );
  }
}

export function validateInodeLimits(inodeSoft: number, inodeHard: number): void {
  if (
    !Number.isInteger(inodeSoft) ||
    !Number.isInteger(inodeHard) ||
    inodeSoft < 0 ||
    inodeHard < 0 ||
    inodeSoft > MAX_INODE_LIMIT ||
    inodeHard > MAX_INODE_LIMIT
  ) {
    throw new StorageQuotaValidationError(
      "INVALID_INODE",
      `Inode limits inodeSoft=${inodeSoft}, inodeHard=${inodeHard} must be integers between 0 and ${MAX_INODE_LIMIT}`,
    );
  }

  const isUnlimited = inodeSoft === 0 && inodeHard === 0;
  const isValidBounded = inodeSoft > 0 && inodeHard >= inodeSoft;

  if (!isUnlimited && !isValidBounded) {
    throw new StorageQuotaValidationError(
      "INVALID_INODE",
      `Invalid inode limits inodeSoft=${inodeSoft}, inodeHard=${inodeHard}: ` +
      "must be (0, 0) or satisfy inodeHard >= inodeSoft > 0",
    );
  }
}

export function validateQuotaUpdateInput(input: {
  username: string;
  softGb: number;
  hardGb: number;
  inodeSoft: number;
  inodeHard: number;
}): void {
  validateUsername(input.username);
  validateBlockLimits(input.softGb, input.hardGb);
  validateInodeLimits(input.inodeSoft, input.inodeHard);
}

export function buildRepquotaCommand(mountPoint: string): CommandSpec {
  validateSafePath(mountPoint, "mountPoint");
  return {
    cmd: "repquota",
    args: ["-u", "-O", "csv", mountPoint],
  };
}

export function buildDfCommand(mountPoint: string): CommandSpec {
  validateSafePath(mountPoint, "mountPoint");
  return {
    cmd: "df",
    args: mountPoint === "/" ? ["-P", "-B1", "/"] : ["-P", "-B1", mountPoint, "/"],
  };
}

export function buildGetentPasswdCommand(username?: string): CommandSpec {
  if (username !== undefined) {
    validateUsername(username);
    return {
      cmd: "getent",
      args: ["passwd", username],
    };
  }
  return {
    cmd: "getent",
    args: ["passwd"],
  };
}

export function buildTestExecutableCommand(commandPath: string): CommandSpec {
  validateSafePath(commandPath, "commandPath");
  return {
    cmd: "test",
    args: ["-x", commandPath],
  };
}

export function buildSetQuotaCommand(params: {
  username: string;
  softGb: number;
  hardGb: number;
  inodeSoft: number;
  inodeHard: number;
  mountPoint: string;
  setQuotaCommand?: string;
  useCustomCommand?: boolean;
}): CommandSpec {
  validateQuotaUpdateInput(params);
  validateSafePath(params.mountPoint, "mountPoint");

  const softKb = params.softGb * KIB_PER_GB;
  const hardKb = params.hardGb * KIB_PER_GB;

  if (params.useCustomCommand && params.setQuotaCommand) {
    validateSafePath(params.setQuotaCommand, "setQuotaCommand");
    if (params.setQuotaCommand.endsWith("/setquota")) {
      return {
        cmd: params.setQuotaCommand,
        args: [
          "-u",
          params.username,
          String(softKb),
          String(hardKb),
          String(params.inodeSoft),
          String(params.inodeHard),
          params.mountPoint,
        ],
      };
    }
    return {
      cmd: params.setQuotaCommand,
      args: [
        params.username,
        String(params.softGb),
        String(params.hardGb),
        String(params.inodeSoft),
        String(params.inodeHard),
      ],
    };
  }

  return {
    cmd: "setquota",
    args: [
      "-u",
      params.username,
      String(softKb),
      String(hardKb),
      String(params.inodeSoft),
      String(params.inodeHard),
      params.mountPoint,
    ],
  };
}

export function buildSyncDefaultsCommand(syncDefaultsCommand: string): CommandSpec {
  validateSafePath(syncDefaultsCommand, "syncDefaultsCommand");
  return {
    cmd: syncDefaultsCommand,
    args: [],
  };
}

export function formatCommandSpec(spec: CommandSpec): string {
  return constructCommand(spec.cmd, spec.args);
}

function normalizeGrace(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || trimmed === "none" || trimmed === "0" || trimmed === "-") {
    return "";
  }
  return trimmed;
}

function parseNonNegativeInt(raw: string | undefined): number | null {
  if (raw === undefined) {
    return null;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const value = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(value) ? value : null;
}

/**
 * Parses `repquota -u -O csv <mountPoint>` stdout.
 * Expected CSV columns:
 * User,BlockStatus,FileStatus,BlockSpaceUsed,BlockSoftLimit,BlockHardLimit,
 * BlockGrace,FileSpaceUsed,FileSoftLimit,FileHardLimit,FileGrace
 */
export function parseRepquotaCsv(stdout: string): Map<string, RepquotaEntry> {
  const result = new Map<string, RepquotaEntry>();

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    const cols = line.split(",").map((c) => c.trim().replace(/^"(.*)"$/, "$1"));
    if (cols.length < 10) {
      continue;
    }

    if (cols[0] === "User" && cols[1] === "BlockStatus") {
      continue;
    }

    const user = cols[0];
    if (!user) {
      continue;
    }

    const blockUsedKb = parseNonNegativeInt(cols[3]);
    const blockSoftKb = parseNonNegativeInt(cols[4]);
    const blockHardKb = parseNonNegativeInt(cols[5]);
    const fileUsed = parseNonNegativeInt(cols[7]);
    const fileSoft = parseNonNegativeInt(cols[8]);
    const fileHard = parseNonNegativeInt(cols[9]);

    if (
      blockUsedKb === null ||
      blockSoftKb === null ||
      blockHardKb === null ||
      fileUsed === null ||
      fileSoft === null ||
      fileHard === null
    ) {
      continue;
    }

    result.set(user, {
      user,
      blockStatus: cols[1] || "ok",
      fileStatus: cols[2] || "ok",
      blockUsedKb,
      blockSoftKb,
      blockHardKb,
      blockGrace: normalizeGrace(cols[6]),
      fileUsed,
      fileSoft,
      fileHard,
      fileGrace: normalizeGrace(cols[10]),
    });
  }

  return result;
}

/**
 * Parses `df -P -B1 <mountPoint> /` stdout (also handles wrapped lines defensively).
 */
export function parseDfOutput(stdout: string): DiskUsage[] {
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const disks: DiskUsage[] = [];
  const seenMounts = new Set<string>();
  let pendingFilesystem: string | null = null;

  for (const line of lines) {
    if (line.startsWith("Filesystem")) {
      pendingFilesystem = null;
      continue;
    }

    const tokens = line.split(/\s+/);
    let combinedTokens = tokens;

    if (pendingFilesystem) {
      combinedTokens = [pendingFilesystem, ...tokens];
      pendingFilesystem = null;
    } else if (tokens.length === 1) {
      pendingFilesystem = tokens[0];
      continue;
    }

    if (combinedTokens.length < 6) {
      continue;
    }

    const filesystem = combinedTokens[0];
    const totalBytes = parseNonNegativeInt(combinedTokens[1]);
    const usedBytes = parseNonNegativeInt(combinedTokens[2]);
    const availableBytes = parseNonNegativeInt(combinedTokens[3]);
    const percentRaw = combinedTokens[4];
    const mountPoint = combinedTokens.slice(5).join(" ");

    if (totalBytes === null || usedBytes === null || availableBytes === null) {
      continue;
    }

    const percentMatch = /^(\d+)%$/.exec(percentRaw);
    const usePercent = percentMatch
      ? Number.parseInt(percentMatch[1], 10)
      : totalBytes > 0
        ? Math.round((usedBytes / totalBytes) * 100)
        : 0;

    if (!seenMounts.has(mountPoint)) {
      seenMounts.add(mountPoint);
      disks.push({
        filesystem,
        mountPoint,
        totalBytes,
        usedBytes,
        availableBytes,
        usePercent,
      });
    }
  }

  return disks;
}

export function parseSingleGetentPasswd(stdout: string): PasswdEntry | undefined {
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    const fields = line.split(":");
    if (fields.length < 7) {
      continue;
    }
    const username = fields[0];
    const uid = parseNonNegativeInt(fields[2]);
    const gid = parseNonNegativeInt(fields[3]);
    if (!username || uid === null || gid === null) {
      continue;
    }
    return {
      username,
      uid,
      gid,
      gecos: fields[4].split(",")[0].trim(),
      homeDir: fields[5],
      shell: fields[6],
    };
  }
  return undefined;
}

export function parseGetentPasswd(stdout: string, minUid: number): PasswdEntry[] {
  const entries: PasswdEntry[] = [];
  const seen = new Set<string>();

  for (const rawLine of stdout.split(/\r?\n/)) {
    const entry = parseSingleGetentPasswd(rawLine);
    if (!entry) {
      continue;
    }
    if (
      entry.uid >= minUid &&
      entry.uid < MAX_UID_EXCLUSIVE &&
      USERNAME_REGEX.test(entry.username) &&
      !seen.has(entry.username)
    ) {
      seen.add(entry.username);
      entries.push(entry);
    }
  }

  return entries;
}

export function deriveQuotaStatus(entry: {
  blockStatus?: string;
  fileStatus?: string;
  blockUsedKb: number;
  blockSoftKb: number;
  blockHardKb: number;
  fileUsed: number;
  fileSoft: number;
  fileHard: number;
}): QuotaHealthStatus {
  const blockStatus = (entry.blockStatus ?? "").toLowerCase();
  const fileStatus = (entry.fileStatus ?? "").toLowerCase();

  if (
    blockStatus === "over" ||
    fileStatus === "over" ||
    (entry.blockHardKb > 0 && entry.blockUsedKb >= entry.blockHardKb) ||
    (entry.fileHard > 0 && entry.fileUsed >= entry.fileHard)
  ) {
    return "over";
  }

  if (
    blockStatus === "grace" ||
    fileStatus === "grace" ||
    (entry.blockSoftKb > 0 && entry.blockUsedKb > entry.blockSoftKb) ||
    (entry.fileSoft > 0 && entry.fileUsed > entry.fileSoft)
  ) {
    return "grace";
  }

  if (
    entry.blockSoftKb === 0 &&
    entry.blockHardKb === 0 &&
    entry.fileSoft === 0 &&
    entry.fileHard === 0
  ) {
    return "unlimited";
  }

  return "ok";
}

export function buildUserQuotaRecord(
  passwd: PasswdEntry,
  repquota: RepquotaEntry | undefined,
  scowName?: string,
): UserStorageQuota {
  const blockUsedKb = repquota?.blockUsedKb ?? 0;
  const blockSoftKb = repquota?.blockSoftKb ?? 0;
  const blockHardKb = repquota?.blockHardKb ?? 0;
  const fileUsed = repquota?.fileUsed ?? 0;
  const fileSoft = repquota?.fileSoft ?? 0;
  const fileHard = repquota?.fileHard ?? 0;
  const blockStatus = repquota?.blockStatus ?? "ok";
  const fileStatus = repquota?.fileStatus ?? "ok";

  return {
    username: passwd.username,
    name: scowName || passwd.gecos || "",
    uid: passwd.uid,
    usedBytes: blockUsedKb * BYTES_PER_KIB,
    usedGb: Number((blockUsedKb / KIB_PER_GB).toFixed(2)),
    softGb: Math.round(blockSoftKb / KIB_PER_GB),
    hardGb: Math.round(blockHardKb / KIB_PER_GB),
    inodeUsed: fileUsed,
    inodeSoft: fileSoft,
    inodeHard: fileHard,
    blockStatus,
    fileStatus,
    blockGrace: repquota?.blockGrace ?? "",
    fileGrace: repquota?.fileGrace ?? "",
    status: deriveQuotaStatus({
      blockStatus,
      fileStatus,
      blockUsedKb,
      blockSoftKb,
      blockHardKb,
      fileUsed,
      fileSoft,
      fileHard,
    }),
  };
}

export function mergeUserQuotas(
  passwdEntries: PasswdEntry[],
  repquotaMap: Map<string, RepquotaEntry>,
  scowNames?: Map<string, string>,
): UserStorageQuota[] {
  return passwdEntries
    .map((entry) => {
      const quota = repquotaMap.get(entry.username) ?? repquotaMap.get(`#${entry.uid}`);
      return buildUserQuotaRecord(entry, quota, scowNames?.get(entry.username));
    })
    .sort((a, b) => {
      if (b.usedBytes !== a.usedBytes) {
        return b.usedBytes - a.usedBytes;
      }
      return a.username.localeCompare(b.username);
    });
}

function toServiceError(err: unknown): ServiceError {
  if (err instanceof ServiceError) {
    return err;
  }
  if (err instanceof StorageQuotaValidationError) {
    const code = err.code === "INVALID_UID" ? Status.PERMISSION_DENIED : Status.INVALID_ARGUMENT;
    return new ServiceError({ code, message: err.message });
  }
  const message = err instanceof Error ? err.message : String(err);
  return new ServiceError({ code: Status.INTERNAL, message });
}

export function createSshRunner(
  address: string,
  logger: Logger,
  keyPair: KeyPair = rootKeyPair,
): <T>(fn: (run: RemoteCommandRunner) => Promise<T>) => Promise<T> {
  return async <T>(fn: (run: RemoteCommandRunner) => Promise<T>): Promise<T> => {
    return await sshConnect(address, "root", keyPair, logger, async (ssh) => {
      const run: RemoteCommandRunner = async (spec, throwIfFailed = true) => {
        const resp = await loggedExec(ssh, logger, throwIfFailed, spec.cmd, spec.args);
        return {
          code: resp.code,
          stdout: resp.stdout,
          stderr: resp.stderr,
        };
      };
      return await fn(run);
    });
  };
}

export async function resolveStorageQuotaTarget(
  em: SqlEntityManager<MySqlDriver>,
  logger: Logger,
  requestedClusterId?: string,
  configOverride?: ResolvedStorageQuotaConfig,
): Promise<{ clusterId: string; loginNodeAddress: string; config: ResolvedStorageQuotaConfig }> {
  const config = configOverride ?? resolveStorageQuotaConfig();

  if (!config.enabled) {
    throw new ServiceError({
      code: Status.FAILED_PRECONDITION,
      message: "Native disk quota management is disabled in mis.yaml (storageQuota.enabled is false)",
    });
  }

  validateSafePath(config.mountPoint, "mountPoint");

  const activatedClusters = await getActivatedClusters(em, logger);
  const targetClusterId =
    requestedClusterId ||
    config.clusterId ||
    getSortedClusterIds(activatedClusters)[0];

  if (!targetClusterId || !activatedClusters[targetClusterId]) {
    throw new ServiceError({
      code: Status.NOT_FOUND,
      message: `Cluster ${targetClusterId ?? "(none)"} is not found or not activated`,
    });
  }

  const clusterConfig = activatedClusters[targetClusterId];
  if (!clusterConfig.loginNodes || clusterConfig.loginNodes.length === 0) {
    throw new ServiceError({
      code: Status.FAILED_PRECONDITION,
      message: `Cluster ${targetClusterId} has no loginNodes configured`,
    });
  }

  const loginNode = getLoginNode(clusterConfig.loginNodes[0]);
  return {
    clusterId: targetClusterId,
    loginNodeAddress: loginNode.address,
    config,
  };
}

async function fetchScowUserNames(
  em: SqlEntityManager<MySqlDriver>,
  usernames: string[],
): Promise<Map<string, string>> {
  if (usernames.length === 0) {
    return new Map();
  }
  const users = await em.find(User, { userId: { $in: usernames } });
  return new Map(users.map((u) => [u.userId, u.name]));
}

async function syncQuotaToDatabase(
  em: SqlEntityManager<MySqlDriver>,
  clusterId: string,
  username: string,
  hardGb: number,
  logger: Logger,
): Promise<void> {
  try {
    const user = await em.findOne(User, { userId: username });
    if (!user) {
      return;
    }
    const existing = await em.findOne(StorageQuota, { user, cluster: clusterId });
    if (existing) {
      existing.storageQuota = hardGb;
    } else {
      em.persist(new StorageQuota({
        user,
        cluster: clusterId,
        storageQuota: hardGb,
      }));
    }
    await em.flush();
  } catch (e) {
    logger.warn(e, "Failed to sync StorageQuota DB record for user %s on cluster %s", username, clusterId);
  }
}

export async function listStorageQuotasWithRunner(
  run: RemoteCommandRunner,
  clusterId: string,
  config: ResolvedStorageQuotaConfig,
  scowNames?: Map<string, string>,
): Promise<ListStorageQuotasResult> {
  try {
    validateSafePath(config.mountPoint, "mountPoint");

    const [repquotaResp, dfResp, passwdResp] = await Promise.all([
      run(buildRepquotaCommand(config.mountPoint), true),
      run(buildDfCommand(config.mountPoint), true),
      run(buildGetentPasswdCommand(), true),
    ]);

    const repquotaMap = parseRepquotaCsv(repquotaResp.stdout);
    const disks = parseDfOutput(dfResp.stdout);
    const passwdEntries = parseGetentPasswd(passwdResp.stdout, config.minUid);
    const users = mergeUserQuotas(passwdEntries, repquotaMap, scowNames);

    return {
      cluster: clusterId,
      mountPoint: config.mountPoint,
      minUid: config.minUid,
      defaultSoftGb: config.defaultSoftGb,
      defaultHardGb: config.defaultHardGb,
      defaultInodeSoft: config.defaultInodeSoft,
      defaultInodeHard: config.defaultInodeHard,
      disks,
      users,
    };
  } catch (err) {
    throw toServiceError(err);
  }
}

export async function queryUserStorageQuotaWithRunner(
  run: RemoteCommandRunner,
  username: string,
  config: ResolvedStorageQuotaConfig,
  scowName?: string,
): Promise<UserStorageQuota> {
  try {
    validateUsername(username);
    validateSafePath(config.mountPoint, "mountPoint");

    const passwdResp = await run(buildGetentPasswdCommand(username), false);
    const passwd = parseSingleGetentPasswd(passwdResp.stdout);
    if (passwdResp.code !== 0 || !passwd) {
      throw new ServiceError({
        code: Status.NOT_FOUND,
        message: `Linux user ${username} is not found on cluster`,
      });
    }

    validateUid(passwd.uid, config.minUid);

    const repquotaResp = await run(buildRepquotaCommand(config.mountPoint), true);
    const repquotaMap = parseRepquotaCsv(repquotaResp.stdout);
    const entry = repquotaMap.get(passwd.username) ?? repquotaMap.get(`#${passwd.uid}`);

    return buildUserQuotaRecord(passwd, entry, scowName);
  } catch (err) {
    throw toServiceError(err);
  }
}

export async function setUserStorageQuotaWithRunner(
  run: RemoteCommandRunner,
  params: {
    username: string;
    softGb: number;
    hardGb: number;
    inodeSoft: number;
    inodeHard: number;
  },
  config: ResolvedStorageQuotaConfig,
  scowName?: string,
): Promise<UserStorageQuota> {
  try {
    validateQuotaUpdateInput(params);
    validateSafePath(config.mountPoint, "mountPoint");

    const passwdResp = await run(buildGetentPasswdCommand(params.username), false);
    const passwd = parseSingleGetentPasswd(passwdResp.stdout);
    if (passwdResp.code !== 0 || !passwd) {
      throw new ServiceError({
        code: Status.NOT_FOUND,
        message: `Linux user ${params.username} is not found on cluster`,
      });
    }

    validateUid(passwd.uid, config.minUid);

    let useCustomCommand = false;
    if (config.setQuotaCommand) {
      validateSafePath(config.setQuotaCommand, "setQuotaCommand");
      const testResp = await run(buildTestExecutableCommand(config.setQuotaCommand), false);
      useCustomCommand = testResp.code === 0;
    }

    const setCmd = buildSetQuotaCommand({
      username: params.username,
      softGb: params.softGb,
      hardGb: params.hardGb,
      inodeSoft: params.inodeSoft,
      inodeHard: params.inodeHard,
      mountPoint: config.mountPoint,
      setQuotaCommand: config.setQuotaCommand,
      useCustomCommand,
    });

    await run(setCmd, true);

    const repquotaResp = await run(buildRepquotaCommand(config.mountPoint), true);
    const repquotaMap = parseRepquotaCsv(repquotaResp.stdout);
    const entry = repquotaMap.get(passwd.username) ?? repquotaMap.get(`#${passwd.uid}`);

    return buildUserQuotaRecord(passwd, entry, scowName);
  } catch (err) {
    throw toServiceError(err);
  }
}

export async function syncDefaultStorageQuotasWithRunner(
  run: RemoteCommandRunner,
  config: ResolvedStorageQuotaConfig,
): Promise<SyncDefaultQuotasResult> {
  try {
    validateSafePath(config.mountPoint, "mountPoint");
    validateBlockLimits(config.defaultSoftGb, config.defaultHardGb);
    validateInodeLimits(config.defaultInodeSoft, config.defaultInodeHard);

    if (config.syncDefaultsCommand) {
      validateSafePath(config.syncDefaultsCommand, "syncDefaultsCommand");
      const testResp = await run(buildTestExecutableCommand(config.syncDefaultsCommand), false);
      if (testResp.code === 0) {
        const beforeRep = parseRepquotaCsv((await run(buildRepquotaCommand(config.mountPoint), true)).stdout);
        const execResp = await run(buildSyncDefaultsCommand(config.syncDefaultsCommand), true);
        const afterRep = parseRepquotaCsv((await run(buildRepquotaCommand(config.mountPoint), true)).stdout);
        const passwdEntries = parseGetentPasswd((await run(buildGetentPasswdCommand(), true)).stdout, config.minUid);

        const syncedUsers = passwdEntries
          .filter((p) => {
            const before = beforeRep.get(p.username);
            const after = afterRep.get(p.username);
            const hadNoQuota = !before || (before.blockSoftKb === 0 && before.blockHardKb === 0);
            const hasQuotaNow = Boolean(after && (after.blockSoftKb > 0 || after.blockHardKb > 0));
            return hadNoQuota && hasQuotaNow;
          })
          .map((p) => p.username);

        return {
          syncedCount: syncedUsers.length,
          syncedUsers,
          output: execResp.stdout.trim(),
        };
      }
    }

    // Native fallback: apply default quota to all eligible users who have no quota limits configured yet.
    const [passwdResp, repquotaResp] = await Promise.all([
      run(buildGetentPasswdCommand(), true),
      run(buildRepquotaCommand(config.mountPoint), true),
    ]);

    const passwdEntries = parseGetentPasswd(passwdResp.stdout, config.minUid);
    const repquotaMap = parseRepquotaCsv(repquotaResp.stdout);

    let useCustomSetCommand = false;
    if (config.setQuotaCommand) {
      validateSafePath(config.setQuotaCommand, "setQuotaCommand");
      const testResp = await run(buildTestExecutableCommand(config.setQuotaCommand), false);
      useCustomSetCommand = testResp.code === 0;
    }

    const syncedUsers: string[] = [];
    for (const entry of passwdEntries) {
      const existing = repquotaMap.get(entry.username) ?? repquotaMap.get(`#${entry.uid}`);
      const isUnset =
        !existing ||
        (existing.blockSoftKb === 0 &&
          existing.blockHardKb === 0 &&
          existing.fileSoft === 0 &&
          existing.fileHard === 0);

      if (!isUnset) {
        continue;
      }

      const cmd = buildSetQuotaCommand({
        username: entry.username,
        softGb: config.defaultSoftGb,
        hardGb: config.defaultHardGb,
        inodeSoft: config.defaultInodeSoft,
        inodeHard: config.defaultInodeHard,
        mountPoint: config.mountPoint,
        setQuotaCommand: config.setQuotaCommand,
        useCustomCommand: useCustomSetCommand,
      });
      await run(cmd, true);
      syncedUsers.push(entry.username);
    }

    return {
      syncedCount: syncedUsers.length,
      syncedUsers,
      output: syncedUsers.length > 0
        ? `Applied default quota (${config.defaultSoftGb}G/${config.defaultHardGb}G) to ${syncedUsers.join(", ")}`
        : "All eligible users already have quotas configured",
    };
  } catch (err) {
    throw toServiceError(err);
  }
}

export async function listLiveStorageQuotas(
  em: SqlEntityManager<MySqlDriver>,
  logger: Logger,
  requestedClusterId?: string,
): Promise<ListStorageQuotasResult> {
  const { clusterId, loginNodeAddress, config } = await resolveStorageQuotaTarget(em, logger, requestedClusterId);
  const withSsh = createSshRunner(loginNodeAddress, logger);

  const rawResult = await withSsh((run) => listStorageQuotasWithRunner(run, clusterId, config));
  const scowNames = await fetchScowUserNames(em, rawResult.users.map((u) => u.username));

  return {
    ...rawResult,
    users: rawResult.users.map((u) => ({
      ...u,
      name: scowNames.get(u.username) || u.name,
    })),
  };
}

export async function queryLiveStorageQuota(
  em: SqlEntityManager<MySqlDriver>,
  logger: Logger,
  username: string,
  requestedClusterId?: string,
): Promise<UserStorageQuota> {
  const { loginNodeAddress, config } = await resolveStorageQuotaTarget(em, logger, requestedClusterId);
  const withSsh = createSshRunner(loginNodeAddress, logger);
  const scowUser = await em.findOne(User, { userId: username });

  return await withSsh((run) => queryUserStorageQuotaWithRunner(run, username, config, scowUser?.name));
}

export async function setLiveStorageQuota(
  em: SqlEntityManager<MySqlDriver>,
  logger: Logger,
  params: {
    clusterId?: string;
    username: string;
    softGb: number;
    hardGb: number;
    inodeSoft: number;
    inodeHard: number;
  },
): Promise<UserStorageQuota> {
  const { clusterId, loginNodeAddress, config } = await resolveStorageQuotaTarget(em, logger, params.clusterId);
  const withSsh = createSshRunner(loginNodeAddress, logger);
  const scowUser = await em.findOne(User, { userId: params.username });

  const updated = await withSsh((run) => setUserStorageQuotaWithRunner(run, params, config, scowUser?.name));
  await syncQuotaToDatabase(em, clusterId, params.username, params.hardGb, logger);

  return updated;
}

export function computeTargetLimitsForMode(
  current: UserStorageQuota,
  mode: ChangeStorageQuotaMode,
  value: number,
  config: ResolvedStorageQuotaConfig,
): { softGb: number; hardGb: number; inodeSoft: number; inodeHard: number } {
  if (!Number.isInteger(value) || value < 0) {
    throw new StorageQuotaValidationError("INVALID_QUOTA", `Quota value ${value} must be a non-negative integer`);
  }

  let targetHardGb: number;
  switch (mode) {
    case ChangeStorageQuotaMode.SET:
      targetHardGb = value;
      break;
    case ChangeStorageQuotaMode.INCREASE:
      targetHardGb = current.hardGb + value;
      break;
    case ChangeStorageQuotaMode.DECREASE:
      targetHardGb = current.hardGb - value;
      break;
    default:
      throw new StorageQuotaValidationError(
        "INVALID_QUOTA",
        `Unsupported change storage quota mode ${String(mode)}`,
      );
  }

  if (targetHardGb < 0 || targetHardGb > MAX_QUOTA_GB) {
    throw new StorageQuotaValidationError(
      "INVALID_QUOTA",
      `Resulting hard quota ${targetHardGb} GB is outside [0, ${MAX_QUOTA_GB}]`,
    );
  }

  if (targetHardGb === 0) {
    return {
      softGb: 0,
      hardGb: 0,
      inodeSoft: 0,
      inodeHard: 0,
    };
  }

  const ratio = config.defaultHardGb > 0 && config.defaultSoftGb > 0
    ? config.defaultSoftGb / config.defaultHardGb
    : 0.8;
  const targetSoftGb = Math.min(targetHardGb, Math.max(1, Math.round(targetHardGb * ratio)));

  const inodeSoft = current.inodeSoft > 0 ? current.inodeSoft : config.defaultInodeSoft;
  const inodeHard = current.inodeHard > 0 ? current.inodeHard : config.defaultInodeHard;

  return {
    softGb: targetSoftGb,
    hardGb: targetHardGb,
    inodeSoft,
    inodeHard,
  };
}

export async function changeLiveStorageQuota(
  em: SqlEntityManager<MySqlDriver>,
  logger: Logger,
  params: {
    clusterId?: string;
    username: string;
    mode: ChangeStorageQuotaMode;
    value: number;
  },
): Promise<{ currentQuota: number }> {
  const { clusterId, loginNodeAddress, config } = await resolveStorageQuotaTarget(em, logger, params.clusterId);
  const withSsh = createSshRunner(loginNodeAddress, logger);
  const scowUser = await em.findOne(User, { userId: params.username });

  const updated = await withSsh(async (run) => {
    const current = await queryUserStorageQuotaWithRunner(run, params.username, config, scowUser?.name);
    const targets = computeTargetLimitsForMode(current, params.mode, params.value, config);
    return await setUserStorageQuotaWithRunner(run, {
      username: params.username,
      ...targets,
    }, config, scowUser?.name);
  });

  await syncQuotaToDatabase(em, clusterId, params.username, updated.hardGb, logger);

  return { currentQuota: updated.hardGb };
}

export async function syncDefaultLiveStorageQuotas(
  em: SqlEntityManager<MySqlDriver>,
  logger: Logger,
  requestedClusterId?: string,
): Promise<SyncDefaultQuotasResult> {
  const { loginNodeAddress, config } = await resolveStorageQuotaTarget(em, logger, requestedClusterId);
  const withSsh = createSshRunner(loginNodeAddress, logger);

  return await withSsh((run) => syncDefaultStorageQuotasWithRunner(run, config));
}

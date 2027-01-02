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
import {
  NormalizedGpuNodeConfig,
  ResolvedGpuGovernanceConfig,
  resolveGpuGovernanceConfig,
} from "@scow/config/build/gpuGovernance";
import { SharedStorageConfigSchema } from "@scow/config/build/sharedStorage";
import { loggedExec, sshConnect } from "@scow/lib-ssh";
import { getActivatedClusters } from "src/bl/clustersUtils";
import {
  CommandSpec,
  queryUserStorageQuotaWithRunner,
  RemoteCommandRunner,
  resolveStorageQuotaConfig,
} from "src/bl/storageQuota";
import { configClusters } from "src/config/clusters";
import { rootKeyPair } from "src/config/env";
import { misConfig } from "src/config/mis";
import { User } from "src/entities/User";

import { runGpuDoctorAudit } from "./doctor";
import { GpuLeaseError, GpuLeaseManager, MikroOrmGpuLeaseStore } from "./lease";
import { buildSharedCacheEnvVars, recommendGpus } from "./recommender";
import {
  collectNodeTelemetryWithRunner,
  IdleHoldingTracker,
  summarizeClusterTelemetry,
} from "./telemetry";
import {
  GpuLeaseRecord,
  NodeTelemetryRecord,
  UserStorageGuidanceRecord,
} from "./types";

const sharedIdleTracker = new IdleHoldingTracker();

interface CachedClusterTelemetry {
  collectedAtMs: number;
  nodes: NodeTelemetryRecord[];
}

const telemetryCache = new Map<string, CachedClusterTelemetry>();

export function clearGpuGovernanceCaches(): void {
  telemetryCache.clear();
  sharedIdleTracker.clear();
}

export async function resolveGpuClusterContext(
  em: SqlEntityManager<MySqlDriver>,
  logger: Logger,
  requestedCluster?: string,
): Promise<{
    clusterId: string;
    config: ResolvedGpuGovernanceConfig;
    sharedStorageConfig?: SharedStorageConfigSchema;
    nodes: NormalizedGpuNodeConfig[];
  }> {
  const activatedClusters = await getActivatedClusters(em, logger);
  const candidateClusterId = requestedCluster
    || misConfig.gpuGovernance?.clusterId
    || getSortedClusterIds(activatedClusters)[0]
    || Object.keys(configClusters)[0];

  if (!candidateClusterId || !configClusters[candidateClusterId]) {
    throw new ServiceError({
      code: Status.NOT_FOUND,
      message: `Cluster ${candidateClusterId || "(none)"} not found`,
    });
  }

  const clusterCfg = configClusters[candidateClusterId];
  const resolved = resolveGpuGovernanceConfig(misConfig.gpuGovernance, clusterCfg.gpuGovernance);

  let nodes = resolved.nodes;
  if (nodes.length === 0 && clusterCfg.loginNodes.length > 0) {
    const loginNode = getLoginNode(clusterCfg.loginNodes[0]);
    nodes = [{
      name: typeof loginNode.name === "string" ? loginNode.name : candidateClusterId,
      host: loginNode.address,
      sshUser: "root",
      partition: "gpu",
      costWeight: 1,
    }];
  }

  return {
    clusterId: candidateClusterId,
    config: resolved,
    sharedStorageConfig: clusterCfg.sharedStorage,
    nodes,
  };
}

function createSshCommandRunner(host: string, sshUser: string, logger: Logger): RemoteCommandRunner {
  return async (spec: CommandSpec, throwIfFailed = false) => {
    return await sshConnect(host, sshUser, rootKeyPair, logger, async (ssh) => {
      const res = await loggedExec(ssh, logger, throwIfFailed, spec.cmd, spec.args);
      return {
        code: res.code,
        stdout: res.stdout,
        stderr: res.stderr,
      };
    });
  };
}

async function loadUserDisplayNames(em: SqlEntityManager<MySqlDriver>): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  try {
    const users = await em.find(User, {});
    for (const u of users) {
      map.set(u.userId, u.name);
    }
  } catch {
    // Ignore DB lookup errors when falling back
  }
  return map;
}

export async function collectClusterTelemetryLive(params: {
  em: SqlEntityManager<MySqlDriver>;
  logger: Logger;
  clusterId: string;
  config: ResolvedGpuGovernanceConfig;
  nodes: NormalizedGpuNodeConfig[];
  leases: GpuLeaseRecord[];
  nodeNameFilter?: string;
  forceRefresh?: boolean;
}): Promise<NodeTelemetryRecord[]> {
  const targetNodes = params.nodeNameFilter
    ? params.nodes.filter((n) => n.name === params.nodeNameFilter)
    : params.nodes;

  const cacheKey = `${params.clusterId}::${params.nodeNameFilter ?? "*"}`;
  const ttlMs = params.config.telemetryCacheTtlSeconds * 1000;
  const cached = telemetryCache.get(cacheKey);
  if (!params.forceRefresh && ttlMs > 0 && cached && Date.now() - cached.collectedAtMs < ttlMs) {
    return cached.nodes;
  }

  const displayNames = await loadUserDisplayNames(params.em);
  const results = await Promise.all(
    targetNodes.map(async (node) => {
      const runner = createSshCommandRunner(node.host, node.sshUser, params.logger);
      return await collectNodeTelemetryWithRunner({
        node,
        runner,
        config: params.config,
        userDisplayNames: displayNames,
        activeLeases: params.leases,
        idleTracker: sharedIdleTracker,
      });
    }),
  );

  if (ttlMs > 0) {
    telemetryCache.set(cacheKey, {
      collectedAtMs: Date.now(),
      nodes: results,
    });
  }

  return results;
}

export async function resolveUserStorageGuidance(params: {
  clusterId: string;
  userId?: string;
  config: ResolvedGpuGovernanceConfig;
  sharedStorageConfig?: SharedStorageConfigSchema;
  nodes: NormalizedGpuNodeConfig[];
  logger: Logger;
}): Promise<UserStorageGuidanceRecord | undefined> {
  const sharedCacheEnv = buildSharedCacheEnvVars(
    params.sharedStorageConfig,
    params.config,
    params.userId,
  );

  if (!params.userId) {
    return {
      quotaChecked: false,
      username: "",
      usedGb: 0,
      softGb: 0,
      hardGb: 0,
      status: "unknown",
      nearOrOverQuota: false,
      warningMessage: "",
      sharedCacheEnv,
    };
  }

  const sqConfig = resolveStorageQuotaConfig(misConfig.storageQuota);
  if (!sqConfig.enabled || params.nodes.length === 0) {
    return {
      quotaChecked: false,
      username: params.userId,
      usedGb: 0,
      softGb: 0,
      hardGb: 0,
      status: "unchecked",
      nearOrOverQuota: false,
      warningMessage: "",
      sharedCacheEnv,
    };
  }

  try {
    const firstNode = params.nodes[0];
    const runner = createSshCommandRunner(firstNode.host, firstNode.sshUser, params.logger);
    const quota = await queryUserStorageQuotaWithRunner(runner, params.userId, sqConfig);
    const usedRatio = quota.softGb > 0 ? quota.usedGb / quota.softGb : 0;
    const nearOrOver = quota.status === "grace" || quota.status === "over" || usedRatio >= 0.8;
    const warningMessage = nearOrOver
      ? `Personal quota for ${params.userId} is ${quota.usedGb.toFixed(1)} / ${quota.softGb} GiB `
        + `(status: ${quota.status}). Point HF_HOME / TORCH_HOME / UV_CACHE_DIR to OpenSCOW shared caches.`
      : "";

    return {
      quotaChecked: true,
      username: params.userId,
      usedGb: quota.usedGb,
      softGb: quota.softGb,
      hardGb: quota.hardGb,
      status: quota.status,
      nearOrOverQuota: nearOrOver,
      warningMessage,
      sharedCacheEnv,
    };
  } catch (err) {
    params.logger.warn({ err, userId: params.userId }, "Failed to query user storage quota for GPU guidance");
    return {
      quotaChecked: false,
      username: params.userId,
      usedGb: 0,
      softGb: 0,
      hardGb: 0,
      status: "unavailable",
      nearOrOverQuota: false,
      warningMessage: "",
      sharedCacheEnv,
    };
  }
}

export function createLiveLeaseManager(params: {
  em: SqlEntityManager<MySqlDriver>;
  logger: Logger;
  config: ResolvedGpuGovernanceConfig;
  nodes: NormalizedGpuNodeConfig[];
}): GpuLeaseManager {
  const store = new MikroOrmGpuLeaseStore(params.em);
  const fetcher = async (clusterId: string, nodeName: string) => {
    const node = params.nodes.find((n) => n.name === nodeName);
    if (!node) {
      return undefined;
    }
    const runner = createSshCommandRunner(node.host, node.sshUser, params.logger);
    const displayNames = await loadUserDisplayNames(params.em);
    return await collectNodeTelemetryWithRunner({
      node,
      runner,
      config: params.config,
      userDisplayNames: displayNames,
      idleTracker: sharedIdleTracker,
    });
  };
  return new GpuLeaseManager(store, params.config, fetcher);
}

export function mapGpuLeaseErrorToServiceError(err: unknown): ServiceError {
  if (err instanceof ServiceError) {
    return err;
  }
  if (err instanceof GpuLeaseError) {
    switch (err.code) {
      case "INVALID_ARGUMENT":
      case "OVERRIDE_REASON_REQUIRED":
        return new ServiceError({ code: Status.INVALID_ARGUMENT, message: err.message });
      case "NOT_FOUND":
        return new ServiceError({ code: Status.NOT_FOUND, message: err.message });
      case "PERMISSION_DENIED":
        return new ServiceError({ code: Status.PERMISSION_DENIED, message: err.message });
      case "LIMIT_EXCEEDED":
      case "INVALID_STATE":
      case "GPU_UNAVAILABLE":
        return new ServiceError({ code: Status.FAILED_PRECONDITION, message: err.message });
    }
  }
  return new ServiceError({
    code: Status.INTERNAL,
    message: err instanceof Error ? err.message : String(err),
  });
}

export {
  buildSharedCacheEnvVars,
  recommendGpus,
  runGpuDoctorAudit,
  summarizeClusterTelemetry,
};

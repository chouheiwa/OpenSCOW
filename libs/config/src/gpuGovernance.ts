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

import { Static, Type } from "@sinclair/typebox";

export const DEFAULT_PROTECTED_PATTERNS: readonly string[] = [
  "scow-*",
  "slapd",
  "slurm*",
  "sub2api*",
  "mihomo*",
  "/Others-Training",
  "Others-Training",
];

export const GpuNodeConfigObjectSchema = Type.Object({
  name: Type.Optional(Type.String({ description: "计算节点展示名称，如 gpu-node-01" })),
  host: Type.String({ description: "节点 SSH 地址或主机名（可含端口 host:port）", minLength: 1 }),
  sshUser: Type.Optional(Type.String({ description: "采集遥测所用 SSH 用户名，默认 root" })),
  partition: Type.Optional(Type.String({ description: "关联 Slurm 分区名，用于生成 sbatch/srun 建议" })),
  costWeight: Type.Optional(Type.Number({
    description: "节点推荐成本权重（越小越优先推荐，默认 1）",
    minimum: 0.1,
  })),
});

export type GpuNodeConfigObject = Static<typeof GpuNodeConfigObjectSchema>;

export const GpuNodeConfigSchema = Type.Union([
  Type.String({ description: "节点 SSH 地址或主机名", minLength: 1 }),
  GpuNodeConfigObjectSchema,
]);

export type GpuNodeConfig = Static<typeof GpuNodeConfigSchema>;

export const GpuIdleDetectionConfigSchema = Type.Object({
  vramThresholdMiB: Type.Integer({
    description: "触发闲置占卡检测的最小显存占用（MiB），默认 4096（4 GiB）",
    minimum: 256,
    default: 4096,
  }),
  utilizationThresholdPercent: Type.Number({
    description: "触发闲置占卡检测的最大 GPU 利用率阈值（%），默认 3%",
    minimum: 0,
    maximum: 100,
    default: 3,
  }),
  sustainedMinutes: Type.Integer({
    description: "持续低于阈值多少分钟后告警，默认 30 分钟",
    minimum: 1,
    maximum: 1440,
    default: 30,
  }),
});

export type GpuIdleDetectionConfig = Static<typeof GpuIdleDetectionConfigSchema>;

export const GpuSafetyMarginConfigSchema = Type.Object({
  minFreeRootGb: Type.Number({
    description: "根分区 / 最低保留可用空间（GiB），低于此值将触发告警并扣分保护系统盘",
    minimum: 1,
    default: 20,
  }),
  minFreeDataDiskGb: Type.Number({
    description: "数据盘（如 /mnt/storage）最低保留可用空间（GiB）",
    minimum: 1,
    default: 50,
  }),
  minFreeHostRamGb: Type.Number({
    description: "宿主机可用内存最低安全余量（GiB）",
    minimum: 1,
    default: 16,
  }),
  rootMountPoint: Type.String({
    description: "系统根分区挂载点路径",
    default: "/",
  }),
  dataMountPoint: Type.String({
    description: "共享数据盘挂载点路径",
    default: "/mnt/storage",
  }),
  defaultOmpThreadsPerGpu: Type.Integer({
    description: "每张推荐 GPU 分配的 OMP_NUM_THREADS/MKL_NUM_THREADS 上限基数",
    minimum: 1,
    maximum: 32,
    default: 4,
  }),
  maxOmpThreads: Type.Integer({
    description: "推荐线程数总上限",
    minimum: 1,
    maximum: 128,
    default: 16,
  }),
});

export type GpuSafetyMarginConfig = Static<typeof GpuSafetyMarginConfigSchema>;

export const GpuLeasePolicyConfigSchema = Type.Object({
  defaultDurationMinutes: Type.Integer({
    description: "默认轻量租约时长（分钟），默认 240（4 小时）",
    minimum: 15,
    maximum: 10080,
    default: 240,
  }),
  maxDurationMinutes: Type.Integer({
    description: "单次租约最长允许时长（分钟），默认 1440（24 小时）",
    minimum: 15,
    maximum: 10080,
    default: 1440,
  }),
  maxActiveLeasesPerUser: Type.Integer({
    description: "单用户同时允许持有的活跃/排队租约数上限",
    minimum: 1,
    maximum: 32,
    default: 2,
  }),
  requireZeroResidueOnRelease: Type.Boolean({
    description: "释放租约前是否强制通过实时遥测校验 0 残留计算 PID",
    default: true,
  }),
});

export type GpuLeasePolicyConfig = Static<typeof GpuLeasePolicyConfigSchema>;

export const GpuGovernanceConfigSchema = Type.Object({
  enabled: Type.Boolean({
    description: "是否启用混合 GPU 治理与智能推荐调度，默认关闭",
    default: false,
  }),
  clusterId: Type.Optional(Type.String({
    description: "默认集群 ID，不配置时回退至第一个已激活集群",
  })),
  nodes: Type.Optional(Type.Array(GpuNodeConfigSchema, {
    description: "纳入混合治理的 GPU 节点列表，未配置时回退至集群登录/首节点",
  })),
  idleDetection: Type.Optional(GpuIdleDetectionConfigSchema),
  safetyMargins: Type.Optional(GpuSafetyMarginConfigSchema),
  protectedPatterns: Type.Optional(Type.Array(Type.String({ minLength: 1 }), {
    description: "受保护的基础设施服务与容器名称通配符白名单（永不误伤或标记为可驱逐）",
  })),
  lease: Type.Optional(GpuLeasePolicyConfigSchema),
  telemetryCacheTtlSeconds: Type.Optional(Type.Integer({
    description: "节点遥测短时缓存 TTL（秒），防止高频轮询冲击节点",
    minimum: 0,
    maximum: 300,
    default: 15,
  })),
  sharedCacheEnvOverrides: Type.Optional(Type.Record(Type.String(), Type.String(), {
    description: "额外注入推荐命令的共享缓存环境变量（将与 sharedStorage 配置合并）",
  })),
}, { description: "混合 GPU 治理、影子感知遥测与智能推荐配置" });

export type GpuGovernanceConfigSchema = Static<typeof GpuGovernanceConfigSchema>;

export interface NormalizedGpuNodeConfig {
  name: string;
  host: string;
  sshUser: string;
  partition: string;
  costWeight: number;
}

export interface ResolvedGpuGovernanceConfig {
  enabled: boolean;
  clusterId?: string;
  nodes: NormalizedGpuNodeConfig[];
  idleDetection: {
    vramThresholdMiB: number;
    utilizationThresholdPercent: number;
    sustainedMinutes: number;
  };
  safetyMargins: {
    minFreeRootGb: number;
    minFreeDataDiskGb: number;
    minFreeHostRamGb: number;
    rootMountPoint: string;
    dataMountPoint: string;
    defaultOmpThreadsPerGpu: number;
    maxOmpThreads: number;
  };
  protectedPatterns: string[];
  lease: {
    defaultDurationMinutes: number;
    maxDurationMinutes: number;
    maxActiveLeasesPerUser: number;
    requireZeroResidueOnRelease: boolean;
  };
  telemetryCacheTtlSeconds: number;
  sharedCacheEnvOverrides: Record<string, string>;
}

export function normalizeGpuNodeConfig(node: GpuNodeConfig): NormalizedGpuNodeConfig {
  if (typeof node === "string") {
    const cleanName = node.split(":")[0];
    return {
      name: cleanName,
      host: node,
      sshUser: "root",
      partition: "gpu",
      costWeight: 1,
    };
  }
  const cleanName = node.name?.trim() || node.host.split(":")[0];
  return {
    name: cleanName,
    host: node.host,
    sshUser: node.sshUser?.trim() || "root",
    partition: node.partition?.trim() || "gpu",
    costWeight: node.costWeight ?? 1,
  };
}

export function isGpuGovernanceEnabled(config?: GpuGovernanceConfigSchema): boolean {
  return Boolean(config?.enabled);
}

/**
 * Resolve effective GPU governance config.
 * Cluster-level config takes precedence over global (mis/portal) config when provided.
 */
export function resolveGpuGovernanceConfig(
  globalConfig?: GpuGovernanceConfigSchema,
  clusterConfig?: GpuGovernanceConfigSchema,
): ResolvedGpuGovernanceConfig {
  const effective = clusterConfig ?? globalConfig;
  const idle = effective?.idleDetection;
  const margins = effective?.safetyMargins;
  const lease = effective?.lease;

  const customPatterns = effective?.protectedPatterns ?? [];
  const mergedProtected = Array.from(new Set([
    ...DEFAULT_PROTECTED_PATTERNS,
    ...customPatterns,
  ]));

  return {
    enabled: Boolean(effective?.enabled),
    clusterId: effective?.clusterId ?? globalConfig?.clusterId,
    nodes: (effective?.nodes ?? []).map(normalizeGpuNodeConfig),
    idleDetection: {
      vramThresholdMiB: idle?.vramThresholdMiB ?? 4096,
      utilizationThresholdPercent: idle?.utilizationThresholdPercent ?? 3,
      sustainedMinutes: idle?.sustainedMinutes ?? 30,
    },
    safetyMargins: {
      minFreeRootGb: margins?.minFreeRootGb ?? 20,
      minFreeDataDiskGb: margins?.minFreeDataDiskGb ?? 50,
      minFreeHostRamGb: margins?.minFreeHostRamGb ?? 16,
      rootMountPoint: margins?.rootMountPoint ?? "/",
      dataMountPoint: margins?.dataMountPoint ?? "/mnt/storage",
      defaultOmpThreadsPerGpu: margins?.defaultOmpThreadsPerGpu ?? 4,
      maxOmpThreads: margins?.maxOmpThreads ?? 16,
    },
    protectedPatterns: mergedProtected,
    lease: {
      defaultDurationMinutes: lease?.defaultDurationMinutes ?? 240,
      maxDurationMinutes: lease?.maxDurationMinutes ?? 1440,
      maxActiveLeasesPerUser: lease?.maxActiveLeasesPerUser ?? 2,
      requireZeroResidueOnRelease: lease?.requireZeroResidueOnRelease ?? true,
    },
    telemetryCacheTtlSeconds: effective?.telemetryCacheTtlSeconds ?? 15,
    sharedCacheEnvOverrides: {
      ...(globalConfig?.sharedCacheEnvOverrides ?? {}),
      ...(clusterConfig?.sharedCacheEnvOverrides ?? {}),
    },
  };
}

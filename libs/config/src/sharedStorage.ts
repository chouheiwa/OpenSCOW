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

export const SharedStorageMountPointObjectSchema = Type.Object({
  name: Type.Optional(Type.String({ description: "挂载点展示名" })),
  path: Type.String({ description: "挂载点路径，如 /mnt/storage", minLength: 1 }),
  description: Type.Optional(Type.String({ description: "挂载点说明" })),
});

export type SharedStorageMountPointObject = Static<typeof SharedStorageMountPointObjectSchema>;

export const SharedStorageMountPointSchema = Type.Union([
  Type.String({ description: "挂载点路径，如 /mnt/storage", minLength: 1 }),
  SharedStorageMountPointObjectSchema,
]);

export type SharedStorageMountPoint = Static<typeof SharedStorageMountPointSchema>;

export const SharedCacheEntrySchema = Type.Object({
  name: Type.String({ description: "共享缓存名称，如 HuggingFace 缓存", minLength: 1 }),
  path: Type.String({ description: "共享缓存绝对路径", minLength: 1 }),
  envVar: Type.String({ description: "对应的环境变量名，如 HF_HOME", minLength: 1 }),
  description: Type.Optional(Type.String({ description: "缓存用途与复用说明" })),
  quotaFree: Type.Boolean({ description: "是否免计个人磁盘配额", default: true }),
  linkMode: Type.Optional(Type.String({ description: "链接模式提示，如 hardlink" })),
  extraEnvVars: Type.Optional(Type.Record(Type.String(), Type.String(), {
    description: "建议一并设置的附加环境变量，如 UV_LINK_MODE: hardlink",
  })),
});

export type SharedCacheEntry = Static<typeof SharedCacheEntrySchema>;

export const PublicPoolEntrySchema = Type.Object({
  name: Type.String({ description: "只读公共资源池名称", minLength: 1 }),
  path: Type.String({ description: "只读公共资源池绝对路径", minLength: 1 }),
  description: Type.Optional(Type.String({ description: "资源池说明" })),
  usageHint: Type.Optional(Type.String({ description: "使用方式提示或命令示例" })),
  category: Type.Optional(Type.Union([
    Type.Literal("model"),
    Type.Literal("dataset"),
    Type.Literal("container"),
    Type.Literal("other"),
  ], { description: "资源分类" })),
});

export type PublicPoolEntry = Static<typeof PublicPoolEntrySchema>;

export const ScratchPolicySchema = Type.Object({
  path: Type.String({ description: "临时目录根路径，如 /data/scratch", minLength: 1 }),
  retentionDays: Type.Integer({ description: "自动清理保留天数", minimum: 1 }),
  description: Type.Optional(Type.String({ description: "临时目录与清理策略说明" })),
});

export type ScratchPolicy = Static<typeof ScratchPolicySchema>;

export const SharedStorageConfigSchema = Type.Object({
  enabled: Type.Boolean({ description: "是否启用共享存储与缓存指引", default: true }),
  mountPoints: Type.Array(SharedStorageMountPointSchema, {
    description: "监控的文件系统挂载点列表",
    default: [],
  }),
  sharedCaches: Type.Array(SharedCacheEntrySchema, {
    description: "共享可写缓存目录配置",
    default: [],
  }),
  publicPools: Type.Array(PublicPoolEntrySchema, {
    description: "只读公共模型/数据集/Apptainer 容器池配置",
    default: [],
  }),
  scratch: Type.Optional(ScratchPolicySchema),
}, { description: "共享存储与缓存复用治理配置" });

export type SharedStorageConfigSchema = Static<typeof SharedStorageConfigSchema>;

export interface NormalizedMountPoint {
  name: string;
  path: string;
  description: string;
}

export function normalizeMountPoint(mp: SharedStorageMountPoint): NormalizedMountPoint {
  if (typeof mp === "string") {
    return { name: mp, path: mp, description: "" };
  }
  return {
    name: mp.name || mp.path,
    path: mp.path,
    description: mp.description || "",
  };
}

export function isSharedStorageEnabled(config?: SharedStorageConfigSchema): boolean {
  if (!config || config.enabled === false) {
    return false;
  }

  return (
    (config.mountPoints?.length ?? 0) > 0
    || (config.sharedCaches?.length ?? 0) > 0
    || (config.publicPools?.length ?? 0) > 0
    || Boolean(config.scratch)
  );
}

/**
 * Resolve the effective sharedStorage config for a cluster.
 * Cluster-level config takes precedence over portal-level default (including explicit enabled: false).
 */
export function resolveSharedStorageConfig(
  portalSharedStorage?: SharedStorageConfigSchema,
  clusterSharedStorage?: SharedStorageConfigSchema,
): SharedStorageConfigSchema | undefined {
  if (clusterSharedStorage !== undefined) {
    return isSharedStorageEnabled(clusterSharedStorage) ? clusterSharedStorage : undefined;
  }

  return isSharedStorageEnabled(portalSharedStorage) ? portalSharedStorage : undefined;
}

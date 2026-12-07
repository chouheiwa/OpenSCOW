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

import { typeboxRouteSchema } from "@ddadaal/next-typed-api-routes-runtime";
import { asyncUnaryCall } from "@ddadaal/tsgrpc-client";
import { status } from "@grpc/grpc-js";
import { StorageServiceClient } from "@scow/protos/build/portal/storage";
import { Static, Type } from "@sinclair/typebox";
import { authenticate } from "src/auth/server";
import { getClient } from "src/utils/client";
import { route } from "src/utils/route";
import { handlegRPCError } from "src/utils/server";

export const DiskQuotaInfo = Type.Object({
  filesystem: Type.String(),
  usedBytes: Type.Number(),
  softLimitBytes: Type.Number(),
  hardLimitBytes: Type.Number(),
  gracePeriod: Type.String(),
  inodesUsed: Type.Number(),
  inodesSoftLimit: Type.Number(),
  inodesHardLimit: Type.Number(),
  inodesGracePeriod: Type.String(),
  overSoftLimit: Type.Boolean(),
});
export type DiskQuotaInfo = Static<typeof DiskQuotaInfo>;

export const MountPointUsage = Type.Object({
  name: Type.String(),
  path: Type.String(),
  description: Type.String(),
  available: Type.Boolean(),
  filesystem: Type.String(),
  totalBytes: Type.Number(),
  usedBytes: Type.Number(),
  availableBytes: Type.Number(),
  usagePercent: Type.Number(),
});
export type MountPointUsage = Static<typeof MountPointUsage>;

export const SharedCacheStatus = Type.Object({
  name: Type.String(),
  path: Type.String(),
  envVar: Type.String(),
  description: Type.String(),
  quotaFree: Type.Boolean(),
  linkMode: Type.String(),
  extraEnvVars: Type.Record(Type.String(), Type.String()),
  exists: Type.Boolean(),
  itemCount: Type.Number(),
});
export type SharedCacheStatus = Static<typeof SharedCacheStatus>;

export const PublicPoolStatus = Type.Object({
  name: Type.String(),
  path: Type.String(),
  description: Type.String(),
  usageHint: Type.String(),
  category: Type.String(),
  exists: Type.Boolean(),
  itemCount: Type.Number(),
  sampleItems: Type.Array(Type.String()),
});
export type PublicPoolStatus = Static<typeof PublicPoolStatus>;

export const ScratchPolicyStatus = Type.Object({
  path: Type.String(),
  retentionDays: Type.Number(),
  description: Type.String(),
  exists: Type.Boolean(),
  available: Type.Boolean(),
  totalBytes: Type.Number(),
  usedBytes: Type.Number(),
  availableBytes: Type.Number(),
  usagePercent: Type.Number(),
});
export type ScratchPolicyStatus = Static<typeof ScratchPolicyStatus>;

export const SharedStorageInfo = Type.Object({
  enabled: Type.Boolean(),
  quotaAvailable: Type.Boolean(),
  userQuotas: Type.Array(DiskQuotaInfo),
  mountPoints: Type.Array(MountPointUsage),
  sharedCaches: Type.Array(SharedCacheStatus),
  publicPools: Type.Array(PublicPoolStatus),
  scratch: Type.Optional(ScratchPolicyStatus),
});
export type SharedStorageInfo = Static<typeof SharedStorageInfo>;

export const GetSharedStorageInfoSchema = typeboxRouteSchema({
  method: "GET",

  query: Type.Object({
    cluster: Type.String(),
  }),

  responses: {
    200: SharedStorageInfo,
    400: Type.Object({ code: Type.Literal("INVALID_CLUSTER") }),
  },
});

const auth = authenticate(() => true);

export default route(GetSharedStorageInfoSchema, async (req, res) => {
  const info = await auth(req, res);

  if (!info) { return; }

  const { cluster } = req.query;
  const client = getClient(StorageServiceClient);

  return await asyncUnaryCall(client, "getSharedStorageInfo", {
    cluster,
    userId: info.identityId,
  }).then((reply) => ({
    200: {
      enabled: reply.enabled,
      quotaAvailable: reply.quotaAvailable,
      userQuotas: reply.userQuotas,
      mountPoints: reply.mountPoints,
      sharedCaches: reply.sharedCaches,
      publicPools: reply.publicPools,
      scratch: reply.scratch,
    },
  }), handlegRPCError({
    [status.NOT_FOUND]: () => ({ 400: { code: "INVALID_CLUSTER" as const } }),
  }));
});

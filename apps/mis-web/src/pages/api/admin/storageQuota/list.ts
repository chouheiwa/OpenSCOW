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
import { asyncClientCall } from "@ddadaal/tsgrpc-client";
import { Status } from "@grpc/grpc-js/build/src/constants";
import { AdminServiceClient } from "@scow/protos/build/server/admin";
import { Static, Type } from "@sinclair/typebox";
import { authenticate } from "src/auth/server";
import { PlatformRole, TenantRole } from "src/models/User";
import { getClient } from "src/utils/client";
import { route } from "src/utils/route";
import { handlegRPCError } from "src/utils/server";

export const DiskUsageInfoSchema = Type.Object({
  filesystem: Type.String(),
  mountPoint: Type.String(),
  totalBytes: Type.Number(),
  usedBytes: Type.Number(),
  availableBytes: Type.Number(),
  usePercent: Type.Number(),
});
export type DiskUsageInfo = Static<typeof DiskUsageInfoSchema>;

export const UserStorageQuotaInfoSchema = Type.Object({
  username: Type.String(),
  name: Type.String(),
  uid: Type.Number(),
  usedBytes: Type.Number(),
  usedGb: Type.Number(),
  softGb: Type.Number(),
  hardGb: Type.Number(),
  inodeUsed: Type.Number(),
  inodeSoft: Type.Number(),
  inodeHard: Type.Number(),
  blockStatus: Type.String(),
  fileStatus: Type.String(),
  blockGrace: Type.String(),
  fileGrace: Type.String(),
  status: Type.String(),
});
export type UserStorageQuotaInfo = Static<typeof UserStorageQuotaInfoSchema>;

export const ListStorageQuotasSchema = typeboxRouteSchema({
  method: "GET",

  query: Type.Object({
    cluster: Type.Optional(Type.String()),
  }),

  responses: {
    200: Type.Object({
      cluster: Type.String(),
      mountPoint: Type.String(),
      minUid: Type.Number(),
      defaultSoftGb: Type.Number(),
      defaultHardGb: Type.Number(),
      defaultInodeSoft: Type.Number(),
      defaultInodeHard: Type.Number(),
      disks: Type.Array(DiskUsageInfoSchema),
      users: Type.Array(UserStorageQuotaInfoSchema),
    }),

    404: Type.Object({
      code: Type.Literal("CLUSTER_NOT_FOUND"),
      message: Type.String(),
    }),

    412: Type.Object({
      code: Type.Literal("FEATURE_DISABLED"),
      message: Type.String(),
    }),
  },
});

const auth = authenticate((info) =>
  info.platformRoles.includes(PlatformRole.PLATFORM_ADMIN) ||
  info.tenantRoles.includes(TenantRole.TENANT_ADMIN),
);

export default /* #__PURE__*/route(ListStorageQuotasSchema, async (req, res) => {
  const info = await auth(req, res);
  if (!info) {
    return;
  }

  const { cluster } = req.query;
  const client = getClient(AdminServiceClient);

  return await asyncClientCall(client, "listStorageQuotas", {
    cluster: cluster || undefined,
  })
    .then((reply) => ({ 200: reply }))
    .catch(handlegRPCError({
      [Status.NOT_FOUND]: (e) => ({ 404: { code: "CLUSTER_NOT_FOUND" as const, message: e.details } }),
      [Status.FAILED_PRECONDITION]: (e) => ({ 412: { code: "FEATURE_DISABLED" as const, message: e.details } }),
    }));
});

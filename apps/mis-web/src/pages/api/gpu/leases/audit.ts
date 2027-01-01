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
import { GpuGovernanceServiceClient } from "@scow/protos/build/server/gpu_governance";
import { Type } from "@sinclair/typebox";
import { authenticate } from "src/auth/server";
import { GpuLeaseAuditEntrySchema } from "src/models/gpuGovernance";
import { PlatformRole, TenantRole } from "src/models/User";
import { getClient } from "src/utils/client";
import { route } from "src/utils/route";

export const GetGpuLeaseAuditSchema = typeboxRouteSchema({
  method: "GET",

  query: Type.Object({
    leaseId: Type.Optional(Type.String()),
    cluster: Type.Optional(Type.String()),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
  }),

  responses: {
    200: Type.Object({
      entries: Type.Array(GpuLeaseAuditEntrySchema),
    }),
  },
});

const auth = authenticate(() => true);

export default /* #__PURE__*/route(GetGpuLeaseAuditSchema, async (req, res) => {
  const info = await auth(req, res);
  if (!info) {
    return;
  }

  const isAdmin =
    info.platformRoles.includes(PlatformRole.PLATFORM_ADMIN)
    || info.tenantRoles.includes(TenantRole.TENANT_ADMIN);

  const client = getClient(GpuGovernanceServiceClient);
  const reply = await asyncClientCall(client, "getGpuLeaseAuditTrail", {
    leaseId: req.query.leaseId || undefined,
    cluster: req.query.cluster || undefined,
    requesterUserId: isAdmin ? undefined : info.identityId,
    limit: req.query.limit ?? 50,
  });

  return { 200: { entries: reply.entries } };
});

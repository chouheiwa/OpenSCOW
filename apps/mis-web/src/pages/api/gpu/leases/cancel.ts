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
import { OperationResult, OperationType } from "@scow/lib-operation-log/build/index";
import { GpuGovernanceServiceClient } from "@scow/protos/build/server/gpu_governance";
import { Type } from "@sinclair/typebox";
import { authenticate } from "src/auth/server";
import { GpuLeaseInfoSchema } from "src/models/gpuGovernance";
import { PlatformRole, TenantRole } from "src/models/User";
import { callLog } from "src/server/operationLog";
import { getClient } from "src/utils/client";
import { route } from "src/utils/route";
import { handlegRPCError, parseIp } from "src/utils/server";

export const CancelGpuLeaseSchema = typeboxRouteSchema({
  method: "POST",

  body: Type.Object({
    leaseId: Type.String({ minLength: 1 }),
    reason: Type.Optional(Type.String()),
  }),

  responses: {
    200: Type.Object({
      lease: GpuLeaseInfoSchema,
      promotedLeaseIds: Type.Array(Type.String()),
    }),
    403: Type.Object({ code: Type.Literal("FORBIDDEN"), message: Type.String() }),
    404: Type.Object({ code: Type.Literal("NOT_FOUND"), message: Type.String() }),
    409: Type.Object({ code: Type.Literal("CONFLICT"), message: Type.String() }),
  },
});

const auth = authenticate(() => true);

export default /* #__PURE__*/route(CancelGpuLeaseSchema, async (req, res) => {
  const info = await auth(req, res);
  if (!info) {
    return;
  }

  const isAdmin =
    info.platformRoles.includes(PlatformRole.PLATFORM_ADMIN)
    || info.tenantRoles.includes(TenantRole.TENANT_ADMIN);

  const client = getClient(GpuGovernanceServiceClient);
  const logPayload = {
    operatorUserId: info.identityId,
    operatorIp: parseIp(req) ?? "",
    operationTypeName: OperationType.customEvent,
    operationTypePayload: {
      type: "gpu_lease_cancel",
      name: { i18n: { default: "Cancel GPU Lease", zhCn: "取消 GPU 排队租约", en: "Cancel GPU Lease" } },
      content: {
        i18n: {
          default: `Cancel lease ${req.body.leaseId}`,
          zhCn: `取消 GPU 排队租约 ${req.body.leaseId}`,
          en: `Cancel lease ${req.body.leaseId}`,
        },
      },
    },
  };

  return await asyncClientCall(client, "cancelGpuLease", {
    leaseId: req.body.leaseId,
    actorUserId: info.identityId,
    actorRole: isAdmin ? "admin" : "user",
    isAdmin,
    reason: req.body.reason || undefined,
  })
    .then(async (reply) => {
      await callLog(logPayload, OperationResult.SUCCESS).catch(() => undefined);
      return {
        200: {
          lease: reply.lease!,
          promotedLeaseIds: reply.promotedLeaseIds,
        },
      };
    })
    .catch(async (err) => {
      await callLog(logPayload, OperationResult.FAIL).catch(() => undefined);
      return handlegRPCError({
        [Status.PERMISSION_DENIED]: (e) => ({ 403: { code: "FORBIDDEN" as const, message: e.details } }),
        [Status.NOT_FOUND]: (e) => ({ 404: { code: "NOT_FOUND" as const, message: e.details } }),
        [Status.FAILED_PRECONDITION]: (e) => ({ 409: { code: "CONFLICT" as const, message: e.details } }),
      })(err);
    });
});

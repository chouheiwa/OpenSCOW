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

export const RequestGpuLeaseSchema = typeboxRouteSchema({
  method: "POST",

  body: Type.Object({
    cluster: Type.Optional(Type.String()),
    nodeName: Type.String({ minLength: 1 }),
    gpuIndices: Type.Array(Type.Integer({ minimum: 0 }), { minItems: 1 }),
    requesterUserId: Type.Optional(Type.String()),
    accountName: Type.Optional(Type.String()),
    purpose: Type.String(),
    workloadMode: Type.Union([
      Type.Literal("container"),
      Type.Literal("slurm"),
      Type.Literal("exclusive"),
    ]),
    durationMinutes: Type.Optional(Type.Integer({ minimum: 15, maximum: 10080 })),
    yieldWilling: Type.Optional(Type.Boolean()),
    yieldFlagPath: Type.Optional(Type.String()),
    priority: Type.Optional(Type.Integer({ minimum: -10, maximum: 100 })),
  }),

  responses: {
    200: Type.Object({
      lease: GpuLeaseInfoSchema,
      warnings: Type.Array(Type.String()),
    }),
    400: Type.Object({ code: Type.Literal("INVALID_ARGUMENT"), message: Type.String() }),
    403: Type.Object({ code: Type.Literal("FORBIDDEN"), message: Type.String() }),
    409: Type.Object({ code: Type.Literal("CONFLICT"), message: Type.String() }),
  },
});

const auth = authenticate(() => true);

export default /* #__PURE__*/route(RequestGpuLeaseSchema, async (req, res) => {
  const info = await auth(req, res);
  if (!info) {
    return;
  }

  const isAdmin =
    info.platformRoles.includes(PlatformRole.PLATFORM_ADMIN)
    || info.tenantRoles.includes(TenantRole.TENANT_ADMIN);

  const targetUser = req.body.requesterUserId?.trim() || info.identityId;
  if (!isAdmin && targetUser !== info.identityId) {
    return {
      403: {
        code: "FORBIDDEN" as const,
        message: "Only administrators may request a GPU lease on behalf of another user.",
      },
    };
  }
  if (!isAdmin && (req.body.priority ?? 0) > 0) {
    return {
      403: {
        code: "FORBIDDEN" as const,
        message: "Elevated lease priority (> 0) is restricted to administrators.",
      },
    };
  }

  const actorRole = isAdmin ? "admin" : "user";
  const client = getClient(GpuGovernanceServiceClient);
  const logPayload = {
    operatorUserId: info.identityId,
    operatorIp: parseIp(req) ?? "",
    operationTypeName: OperationType.customEvent,
    operationTypePayload: {
      type: "gpu_lease_request",
      name: { i18n: { default: "Request GPU Lease", zhCn: "申请 GPU 租约", en: "Request GPU Lease" } },
      content: {
        i18n: {
          default: `Requested GPU lease on ${req.body.nodeName} [${req.body.gpuIndices.join(",")}] for ${targetUser}`,
          zhCn: `为用户 ${targetUser} 申请节点 ${req.body.nodeName} GPU [${req.body.gpuIndices.join(",")}] 租约`,
          en: `Requested GPU lease on ${req.body.nodeName} [${req.body.gpuIndices.join(",")}] for ${targetUser}`,
        },
      },
    },
  };

  return await asyncClientCall(client, "requestGpuLease", {
    cluster: req.body.cluster || undefined,
    nodeName: req.body.nodeName,
    gpuIndices: req.body.gpuIndices,
    requesterUserId: targetUser,
    requesterName: targetUser === info.identityId ? (info.name || info.identityId) : targetUser,
    accountName: req.body.accountName || undefined,
    purpose: req.body.purpose,
    workloadMode: req.body.workloadMode,
    durationMinutes: req.body.durationMinutes,
    yieldWilling: req.body.yieldWilling,
    yieldFlagPath: req.body.yieldFlagPath,
    priority: isAdmin ? req.body.priority : 0,
    actorUserId: info.identityId,
    actorRole,
  })
    .then(async (reply) => {
      await callLog(logPayload, OperationResult.SUCCESS).catch(() => undefined);
      return {
        200: {
          lease: reply.lease!,
          warnings: reply.warnings,
        },
      };
    })
    .catch(async (err) => {
      await callLog(logPayload, OperationResult.FAIL).catch(() => undefined);
      return handlegRPCError({
        [Status.INVALID_ARGUMENT]: (e) => ({ 400: { code: "INVALID_ARGUMENT" as const, message: e.details } }),
        [Status.PERMISSION_DENIED]: (e) => ({ 403: { code: "FORBIDDEN" as const, message: e.details } }),
        [Status.FAILED_PRECONDITION]: (e) => ({ 409: { code: "CONFLICT" as const, message: e.details } }),
      })(err);
    });
});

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
import { OperationResult, OperationType } from "@scow/lib-operation-log/build/index";
import { GpuGovernanceServiceClient } from "@scow/protos/build/server/gpu_governance";
import { Type } from "@sinclair/typebox";
import { authenticate } from "src/auth/server";
import { GpuLeaseInfoSchema } from "src/models/gpuGovernance";
import { callLog } from "src/server/operationLog";
import { getMisClient } from "src/utils/client";
import { route } from "src/utils/route";
import { handlegRPCError, parseIp } from "src/utils/server";

export const RequestPortalGpuLeaseSchema = typeboxRouteSchema({
  method: "POST",

  body: Type.Object({
    cluster: Type.Optional(Type.String()),
    nodeName: Type.String({ minLength: 1 }),
    gpuIndices: Type.Array(Type.Integer({ minimum: 0 }), { minItems: 1 }),
    purpose: Type.String(),
    workloadMode: Type.Union([
      Type.Literal("container"),
      Type.Literal("slurm"),
      Type.Literal("exclusive"),
    ]),
    durationMinutes: Type.Optional(Type.Integer({ minimum: 15, maximum: 10080 })),
    yieldWilling: Type.Optional(Type.Boolean()),
    yieldFlagPath: Type.Optional(Type.String()),
  }),

  responses: {
    200: Type.Object({
      lease: GpuLeaseInfoSchema,
      warnings: Type.Array(Type.String()),
    }),
    400: Type.Object({ code: Type.Literal("INVALID_ARGUMENT"), message: Type.String() }),
    409: Type.Object({ code: Type.Literal("CONFLICT"), message: Type.String() }),
    503: Type.Object({ code: Type.Literal("MIS_UNAVAILABLE"), message: Type.String() }),
  },
});

const auth = authenticate(() => true);

export default route(RequestPortalGpuLeaseSchema, async (req, res) => {
  const info = await auth(req, res);
  if (!info) { return; }

  if (!getMisClient) {
    return { 503: { code: "MIS_UNAVAILABLE" as const, message: "MIS backend is not configured for Portal." } };
  }

  const client = getMisClient(GpuGovernanceServiceClient);
  const logPayload = {
    operatorUserId: info.identityId,
    operatorIp: parseIp(req) ?? "",
    operationTypeName: OperationType.customEvent,
    operationTypePayload: {
      type: "gpu_lease_request",
      name: { i18n: { default: "Request GPU Lease", zhCn: "申请 GPU 租约", en: "Request GPU Lease" } },
      content: {
        i18n: {
          default: `Requested GPU lease on ${req.body.nodeName} [${req.body.gpuIndices.join(",")}]`,
          zhCn: `申请节点 ${req.body.nodeName} GPU [${req.body.gpuIndices.join(",")}] 租约`,
          en: `Requested GPU lease on ${req.body.nodeName} [${req.body.gpuIndices.join(",")}]`,
        },
      },
    },
  };

  return await asyncUnaryCall(client, "requestGpuLease", {
    cluster: req.body.cluster || undefined,
    nodeName: req.body.nodeName,
    gpuIndices: req.body.gpuIndices,
    requesterUserId: info.identityId,
    requesterName: info.name || info.identityId,
    purpose: req.body.purpose,
    workloadMode: req.body.workloadMode,
    durationMinutes: req.body.durationMinutes,
    yieldWilling: req.body.yieldWilling,
    yieldFlagPath: req.body.yieldFlagPath,
    priority: 0,
    actorUserId: info.identityId,
    actorRole: "user",
  }).then(async (reply) => {
    await callLog(logPayload, OperationResult.SUCCESS).catch(() => undefined);
    return { 200: { lease: reply.lease!, warnings: reply.warnings } };
  }, async (err) => {
    await callLog(logPayload, OperationResult.FAIL).catch(() => undefined);
    return handlegRPCError({
      [status.INVALID_ARGUMENT]: (e) => ({ 400: { code: "INVALID_ARGUMENT" as const, message: e.details } }),
      [status.FAILED_PRECONDITION]: (e) => ({ 409: { code: "CONFLICT" as const, message: e.details } }),
    })(err);
  });
});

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
import { GpuGovernanceServiceClient } from "@scow/protos/build/server/gpu_governance";
import { Type } from "@sinclair/typebox";
import { authenticate } from "src/auth/server";
import { RecommendGpusResponseSchema } from "src/models/gpuGovernance";
import { getMisClient } from "src/utils/client";
import { route } from "src/utils/route";
import { handlegRPCError } from "src/utils/server";

export const RecommendPortalGpusSchema = typeboxRouteSchema({
  method: "POST",

  body: Type.Object({
    cluster: Type.Optional(Type.String()),
    vramMb: Type.Integer({ minimum: 0 }),
    gpuCount: Type.Integer({ minimum: 1, maximum: 64 }),
    mode: Type.Union([Type.Literal("slurm"), Type.Literal("container")]),
    preferredArchitecture: Type.Optional(Type.String()),
    minHostRamMb: Type.Optional(Type.Integer({ minimum: 0 })),
    minDataDiskGb: Type.Optional(Type.Number({ minimum: 0 })),
    preferNode: Type.Optional(Type.String()),
  }),

  responses: {
    200: RecommendGpusResponseSchema,
    404: Type.Object({ code: Type.Literal("CLUSTER_NOT_FOUND"), message: Type.String() }),
    503: Type.Object({ code: Type.Literal("MIS_UNAVAILABLE"), message: Type.String() }),
  },
});

const auth = authenticate(() => true);

export default route(RecommendPortalGpusSchema, async (req, res) => {
  const info = await auth(req, res);
  if (!info) { return; }

  if (!getMisClient) {
    return { 503: { code: "MIS_UNAVAILABLE" as const, message: "MIS backend is not configured for Portal." } };
  }

  const b = req.body;
  const client = getMisClient(GpuGovernanceServiceClient);
  return await asyncUnaryCall(client, "recommendGpus", {
    cluster: b.cluster || undefined,
    userId: info.identityId,
    vramMb: b.vramMb,
    gpuCount: b.gpuCount,
    mode: b.mode,
    preferredArchitecture: b.preferredArchitecture || undefined,
    minHostRamMb: b.minHostRamMb,
    minDataDiskGb: b.minDataDiskGb,
    preferNode: b.preferNode || undefined,
  }).then((reply) => ({
    200: {
      enabled: reply.enabled,
      cluster: reply.cluster,
      mode: reply.mode,
      best: reply.best ? {
        ...reply.best,
        scoreBreakdown: reply.best.scoreBreakdown ?? {
          healthPolicyScore: 0,
          vramArchScore: 0,
          ramDiskQuotaScore: 0,
          costBalanceScore: 0,
          totalScore: 0,
        },
      } : undefined,
      candidates: reply.candidates.map((c) => ({
        ...c,
        scoreBreakdown: c.scoreBreakdown ?? {
          healthPolicyScore: 0,
          vramArchScore: 0,
          ramDiskQuotaScore: 0,
          costBalanceScore: 0,
          totalScore: 0,
        },
      })),
      rejectedNodes: reply.rejectedNodes,
      storageGuidance: reply.storageGuidance,
      warnings: reply.warnings,
    },
  }), handlegRPCError({
    [status.NOT_FOUND]: (e) => ({ 404: { code: "CLUSTER_NOT_FOUND" as const, message: e.details } }),
  }));
});

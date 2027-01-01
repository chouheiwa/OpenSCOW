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
import { GpuTelemetryResponseSchema } from "src/models/gpuGovernance";
import { getMisClient } from "src/utils/client";
import { route } from "src/utils/route";
import { handlegRPCError } from "src/utils/server";

export const GetPortalGpuStatusSchema = typeboxRouteSchema({
  method: "GET",

  query: Type.Object({
    cluster: Type.Optional(Type.String()),
    nodeName: Type.Optional(Type.String()),
    forceRefresh: Type.Optional(Type.Boolean()),
  }),

  responses: {
    200: GpuTelemetryResponseSchema,
    404: Type.Object({ code: Type.Literal("CLUSTER_NOT_FOUND"), message: Type.String() }),
    503: Type.Object({ code: Type.Literal("MIS_UNAVAILABLE"), message: Type.String() }),
  },
});

const auth = authenticate(() => true);

export default route(GetPortalGpuStatusSchema, async (req, res) => {
  const info = await auth(req, res);
  if (!info) { return; }

  if (!getMisClient) {
    return { 503: { code: "MIS_UNAVAILABLE" as const, message: "MIS backend is not configured for Portal." } };
  }

  const client = getMisClient(GpuGovernanceServiceClient);
  return await asyncUnaryCall(client, "getGpuTelemetry", {
    cluster: req.query.cluster || undefined,
    nodeName: req.query.nodeName || undefined,
    userId: info.identityId,
    forceRefresh: Boolean(req.query.forceRefresh),
  }).then((reply) => ({
    200: {
      enabled: reply.enabled,
      cluster: reply.cluster,
      collectedAt: reply.collectedAt,
      summary: reply.summary ?? {
        totalNodes: 0,
        reachableNodes: 0,
        totalGpus: 0,
        idleGpus: 0,
        slurmGpus: 0,
        dockerGpus: 0,
        hostGpus: 0,
        faultedGpus: 0,
        idleWarningGpus: 0,
        activeLeases: 0,
        queuedLeases: 0,
      },
      nodes: reply.nodes,
      storageGuidance: reply.storageGuidance,
      protectedPatterns: reply.protectedPatterns,
    },
  }), handlegRPCError({
    [status.NOT_FOUND]: (e) => ({ 404: { code: "CLUSTER_NOT_FOUND" as const, message: e.details } }),
  }));
});

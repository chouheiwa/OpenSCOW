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
import { GpuLeaseInfoSchema } from "src/models/gpuGovernance";
import { getMisClient } from "src/utils/client";
import { route } from "src/utils/route";
import { handlegRPCError } from "src/utils/server";

export const ListPortalGpuLeasesSchema = typeboxRouteSchema({
  method: "GET",

  query: Type.Object({
    cluster: Type.Optional(Type.String()),
    nodeName: Type.Optional(Type.String()),
    status: Type.Optional(Type.String()),
  }),

  responses: {
    200: Type.Object({
      cluster: Type.String(),
      leases: Type.Array(GpuLeaseInfoSchema),
    }),
    404: Type.Object({ code: Type.Literal("CLUSTER_NOT_FOUND"), message: Type.String() }),
    503: Type.Object({ code: Type.Literal("MIS_UNAVAILABLE"), message: Type.String() }),
  },
});

const auth = authenticate(() => true);

export default route(ListPortalGpuLeasesSchema, async (req, res) => {
  const info = await auth(req, res);
  if (!info) { return; }

  if (!getMisClient) {
    return { 503: { code: "MIS_UNAVAILABLE" as const, message: "MIS backend is not configured for Portal." } };
  }

  const client = getMisClient(GpuGovernanceServiceClient);
  return await asyncUnaryCall(client, "listGpuLeases", {
    cluster: req.query.cluster || undefined,
    nodeName: req.query.nodeName || undefined,
    status: req.query.status || undefined,
  }).then((reply) => ({ 200: reply }), handlegRPCError({
    [status.NOT_FOUND]: (e) => ({ 404: { code: "CLUSTER_NOT_FOUND" as const, message: e.details } }),
  }));
});

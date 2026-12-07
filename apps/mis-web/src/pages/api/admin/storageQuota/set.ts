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
import { Type } from "@sinclair/typebox";
import { authenticate } from "src/auth/server";
import { PlatformRole, TenantRole } from "src/models/User";
import { UserStorageQuotaInfoSchema } from "src/pages/api/admin/storageQuota/list";
import { getClient } from "src/utils/client";
import { route } from "src/utils/route";
import { handlegRPCError } from "src/utils/server";

const USERNAME_REGEX = /^[a-z][a-z0-9_-]{1,31}$/;

export const SetStorageQuotaSchema = typeboxRouteSchema({
  method: "PUT",

  body: Type.Object({
    cluster: Type.Optional(Type.String()),
    username: Type.String(),
    softGb: Type.Integer({ minimum: 0, maximum: 4096 }),
    hardGb: Type.Integer({ minimum: 0, maximum: 4096 }),
    inodeSoft: Type.Integer({ minimum: 0, maximum: 100000000 }),
    inodeHard: Type.Integer({ minimum: 0, maximum: 100000000 }),
  }),

  responses: {
    200: Type.Object({
      user: UserStorageQuotaInfoSchema,
    }),

    400: Type.Object({
      code: Type.Literal("INVALID_ARGUMENT"),
      message: Type.String(),
    }),

    403: Type.Object({
      code: Type.Literal("UID_NOT_ALLOWED"),
      message: Type.String(),
    }),

    404: Type.Object({
      code: Type.Literal("NOT_FOUND"),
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

export default /* #__PURE__*/route(SetStorageQuotaSchema, async (req, res) => {
  const info = await auth(req, res);
  if (!info) {
    return;
  }

  const { cluster, username, softGb, hardGb, inodeSoft, inodeHard } = req.body;

  if (!USERNAME_REGEX.test(username)) {
    return { 400: { code: "INVALID_ARGUMENT" as const, message: `Invalid username "${username}"` } };
  }

  const validBlocks = (softGb === 0 && hardGb === 0) || (softGb > 0 && hardGb >= softGb);
  if (!validBlocks) {
    return {
      400: {
        code: "INVALID_ARGUMENT" as const,
        message: "softGb and hardGb must both be 0 (unlimited) or satisfy hardGb >= softGb > 0",
      },
    };
  }

  const validInodes = (inodeSoft === 0 && inodeHard === 0) || (inodeSoft > 0 && inodeHard >= inodeSoft);
  if (!validInodes) {
    return {
      400: {
        code: "INVALID_ARGUMENT" as const,
        message: "inodeSoft and inodeHard must both be 0 (unlimited) or satisfy inodeHard >= inodeSoft > 0",
      },
    };
  }

  const client = getClient(AdminServiceClient);

  return await asyncClientCall(client, "setStorageQuota", {
    cluster: cluster || undefined,
    username,
    softGb,
    hardGb,
    inodeSoft,
    inodeHard,
  })
    .then(({ user }) => {
      if (!user) {
        return { 404: { code: "NOT_FOUND" as const, message: `User ${username} not found` } };
      }
      return { 200: { user } };
    })
    .catch(handlegRPCError({
      [Status.INVALID_ARGUMENT]: (e) => ({ 400: { code: "INVALID_ARGUMENT" as const, message: e.details } }),
      [Status.PERMISSION_DENIED]: (e) => ({ 403: { code: "UID_NOT_ALLOWED" as const, message: e.details } }),
      [Status.NOT_FOUND]: (e) => ({ 404: { code: "NOT_FOUND" as const, message: e.details } }),
      [Status.FAILED_PRECONDITION]: (e) => ({ 412: { code: "FEATURE_DISABLED" as const, message: e.details } }),
    }));
});

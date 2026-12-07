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

import {
  apiRequest,
  buildAuthHeaders,
  buildDryRunPlan,
  requireBaseUrl,
} from "src/admin/http";
import { formatDryRunHuman, formatTable, outputData } from "src/admin/output";
import { redactHeaders, redactValue } from "src/admin/redact";
import {
  DryRunMultiStepPlan,
  GetAllUsersResponse,
  ResolvedAdminContext,
} from "src/admin/types";

export interface UserListArgs {
  page?: number;
  pageSize?: number;
  search?: string;
  role?: string;
  sortField?: string;
  sortOrder?: string;
}

export async function handleUserList(ctx: ResolvedAdminContext, args: UserListArgs): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);
  const data = await apiRequest<GetAllUsersResponse>(ctx, {
    method: "GET",
    url: `${baseUrl}/mis/api/admin/getAllUsers`,
    query: {
      page: args.page,
      pageSize: args.pageSize,
      idOrName: args.search,
      platformRole: args.role,
      sortField: args.sortField,
      sortOrder: args.sortOrder,
    },
  });

  outputData(ctx.json, data, (res) => {
    const table = formatTable(res.platformUsers, [
      { header: "USER_ID", value: (u) => u.userId },
      { header: "NAME", value: (u) => u.name },
      { header: "TENANT", value: (u) => u.tenantName },
      { header: "ACCOUNTS", value: (u) => (u.availableAccounts ?? []).join(",") || "-" },
      { header: "CREATED_AT", value: (u) => u.createTime ?? "-" },
    ], "No users found.");
    return `${table}\nTotal: ${res.totalCount}`;
  });
}

export interface UserCreateArgs {
  userId: string;
  name: string;
  email: string;
  password: string;
  account?: string;
}

export async function handleUserCreate(ctx: ResolvedAdminContext, args: UserCreateArgs): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);
  const createUrl = `${baseUrl}/mis/api/users/create`;
  const createBody = {
    identityId: args.userId,
    name: args.name,
    email: args.email,
    password: args.password,
  };

  if (ctx.dryRun) {
    const headers = buildAuthHeaders(ctx, true);
    if (args.account) {
      const addUrl = `${baseUrl}/mis/api/users/addToAccount`;
      const addBody = {
        identityId: args.userId,
        accountName: args.account,
        name: args.name,
      };
      const plan: DryRunMultiStepPlan = {
        dryRun: true,
        steps: [
          {
            step: "Create user",
            method: "POST",
            url: createUrl,
            headers: redactHeaders(headers),
            body: redactValue(createBody),
          },
          {
            step: "Add user to account",
            method: "POST",
            url: addUrl,
            headers: redactHeaders(headers),
            body: redactValue(addBody),
          },
        ],
      };
      outputData(ctx.json, plan, formatDryRunHuman);
      return;
    }

    const plan = buildDryRunPlan("POST", createUrl, headers, createBody);
    outputData(ctx.json, plan, formatDryRunHuman);
    return;
  }

  const created = await apiRequest<{ createdInAuth: boolean }>(ctx, {
    method: "POST",
    url: createUrl,
    body: createBody,
  });

  let addedToAccount: string | undefined;
  if (args.account) {
    await apiRequest<null>(ctx, {
      method: "POST",
      url: `${baseUrl}/mis/api/users/addToAccount`,
      body: {
        identityId: args.userId,
        accountName: args.account,
        name: args.name,
      },
    });
    addedToAccount = args.account;
  }

  const result = {
    ok: true,
    userId: args.userId,
    name: args.name,
    email: args.email,
    createdInAuth: created?.createdInAuth ?? true,
    ...(addedToAccount ? { account: addedToAccount } : {}),
  };

  outputData(ctx.json, result, (r) => {
    const acctText = r.account ? ` and added to account ${r.account}` : "";
    return `Created user ${r.userId} (${r.name})${acctText}.`;
  });
}

export interface UserPasswdArgs {
  userId: string;
  password: string;
}

export async function handleUserPasswd(ctx: ResolvedAdminContext, args: UserPasswdArgs): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);
  const url = `${baseUrl}/mis/api/admin/changePassword`;
  const body = {
    identityId: args.userId,
    newPassword: args.password,
  };

  if (ctx.dryRun) {
    const plan = buildDryRunPlan("PATCH", url, buildAuthHeaders(ctx, true), body);
    outputData(ctx.json, plan, formatDryRunHuman);
    return;
  }

  await apiRequest<null>(ctx, {
    method: "PATCH",
    url,
    body,
  });

  const result = {
    ok: true,
    userId: args.userId,
  };
  outputData(ctx.json, result, (r) => `Updated password for user ${r.userId}.`);
}

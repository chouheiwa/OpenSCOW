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
  buildUrlWithQuery,
  requireBaseUrl,
} from "src/admin/http";
import {
  formatDryRunHuman,
  formatMoney,
  formatTable,
  outputData,
  ScowCliError,
} from "src/admin/output";
import {
  GetAllAccountsResponse,
  GetAllUsersResponse,
  GetWhitelistedAccountsResponse,
  ResolvedAdminContext,
} from "src/admin/types";

async function lookupUserName(ctx: ResolvedAdminContext, baseUrl: string, userId: string): Promise<string> {
  const res = await apiRequest<GetAllUsersResponse>(ctx, {
    method: "GET",
    url: `${baseUrl}/mis/api/admin/getAllUsers`,
    query: {
      idOrName: userId,
      page: 1,
      pageSize: 50,
    },
  });
  const matched = res.platformUsers.find((u) => u.userId === userId);
  if (!matched) {
    throw new ScowCliError({
      code: "USER_NOT_FOUND",
      message: `Cannot resolve display name for user "${userId}". `
        + "Specify --name / --owner-name explicitly or verify the user exists.",
    });
  }
  return matched.name;
}

async function lookupAccountTenant(
  ctx: ResolvedAdminContext,
  baseUrl: string,
  accountName: string,
): Promise<string> {
  try {
    const res = await apiRequest<GetAllAccountsResponse>(ctx, {
      method: "GET",
      url: `${baseUrl}/mis/api/admin/getAllAccounts`,
    });
    const matched = res.results.find((a) => a.accountName === accountName);
    return matched?.tenantName || "default";
  } catch {
    return "default";
  }
}

export async function handleAccountList(ctx: ResolvedAdminContext): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);
  const data = await apiRequest<GetAllAccountsResponse>(ctx, {
    method: "GET",
    url: `${baseUrl}/mis/api/admin/getAllAccounts`,
  });

  outputData(ctx.json, data, (res) => {
    const table = formatTable(res.results, [
      { header: "ACCOUNT", value: (a) => a.accountName },
      { header: "TENANT", value: (a) => a.tenantName },
      { header: "OWNER", value: (a) => `${a.ownerId} (${a.ownerName})` },
      { header: "USERS", value: (a) => String(a.userCount) },
      { header: "BLOCKED", value: (a) => (a.blocked ? "yes" : "no") },
      { header: "WHITELIST", value: (a) => (a.isInWhitelist ? "yes" : "no") },
      { header: "BALANCE", value: (a) => formatMoney(a.balance) },
      { header: "COMMENT", value: (a) => a.comment || "-" },
    ], "No accounts found.");
    return `${table}\nTotal: ${res.results.length}`;
  });
}

export interface AccountCreateArgs {
  accountName: string;
  owner: string;
  ownerName?: string;
  comment?: string;
}

export async function handleAccountCreate(ctx: ResolvedAdminContext, args: AccountCreateArgs): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);
  const url = `${baseUrl}/mis/api/tenant/createAccount`;

  if (ctx.dryRun) {
    const body = {
      accountName: args.accountName,
      ownerId: args.owner,
      ownerName: args.ownerName ?? "<resolved-from-getAllUsers>",
      ...(args.comment !== undefined ? { comment: args.comment } : {}),
    };
    const plan = buildDryRunPlan("POST", url, buildAuthHeaders(ctx, true), body);
    outputData(ctx.json, plan, formatDryRunHuman);
    return;
  }

  const ownerName = args.ownerName ?? await lookupUserName(ctx, baseUrl, args.owner);
  const body = {
    accountName: args.accountName,
    ownerId: args.owner,
    ownerName,
    ...(args.comment !== undefined ? { comment: args.comment } : {}),
  };

  await apiRequest<Record<string, unknown>>(ctx, {
    method: "POST",
    url,
    body,
  });

  const result = {
    ok: true,
    accountName: args.accountName,
    ownerId: args.owner,
    ownerName,
    ...(args.comment !== undefined ? { comment: args.comment } : {}),
  };
  outputData(ctx.json, result, (r) =>
    `Created account ${r.accountName} (owner: ${r.ownerId} / ${r.ownerName}).`,
  );
}

export interface AccountAddUserArgs {
  accountName: string;
  userId: string;
  name?: string;
}

export async function handleAccountAddUser(ctx: ResolvedAdminContext, args: AccountAddUserArgs): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);
  const url = `${baseUrl}/mis/api/users/addToAccount`;

  if (ctx.dryRun) {
    const body = {
      accountName: args.accountName,
      identityId: args.userId,
      name: args.name ?? "<resolved-from-getAllUsers>",
    };
    const plan = buildDryRunPlan("POST", url, buildAuthHeaders(ctx, true), body);
    outputData(ctx.json, plan, formatDryRunHuman);
    return;
  }

  const name = args.name ?? await lookupUserName(ctx, baseUrl, args.userId);
  await apiRequest<null>(ctx, {
    method: "POST",
    url,
    body: {
      accountName: args.accountName,
      identityId: args.userId,
      name,
    },
  });

  const result = {
    ok: true,
    accountName: args.accountName,
    userId: args.userId,
    name,
  };
  outputData(ctx.json, result, (r) =>
    `Added user ${r.userId} (${r.name}) to account ${r.accountName}.`,
  );
}

export interface AccountRemoveUserArgs {
  accountName: string;
  userId: string;
}

export async function handleAccountRemoveUser(ctx: ResolvedAdminContext, args: AccountRemoveUserArgs): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);
  const rawUrl = `${baseUrl}/mis/api/users/removeFromAccount`;
  const query = {
    accountName: args.accountName,
    identityId: args.userId,
  };

  if (ctx.dryRun) {
    const plan = buildDryRunPlan("DELETE", buildUrlWithQuery(rawUrl, query), buildAuthHeaders(ctx, false));
    outputData(ctx.json, plan, formatDryRunHuman);
    return;
  }

  await apiRequest<null>(ctx, {
    method: "DELETE",
    url: rawUrl,
    query,
  });

  const result = {
    ok: true,
    accountName: args.accountName,
    userId: args.userId,
  };
  outputData(ctx.json, result, (r) =>
    `Removed user ${r.userId} from account ${r.accountName}.`,
  );
}

export interface AccountBlockArgs {
  accountName: string;
  userId?: string;
  tenant?: string;
}

export async function handleAccountBlock(ctx: ResolvedAdminContext, args: AccountBlockArgs): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);

  if (args.userId) {
    const url = `${baseUrl}/mis/api/users/blockInAccount`;
    const body = {
      accountName: args.accountName,
      identityId: args.userId,
    };
    if (ctx.dryRun) {
      const plan = buildDryRunPlan("PUT", url, buildAuthHeaders(ctx, true), body);
      outputData(ctx.json, plan, formatDryRunHuman);
      return;
    }

    const res = await apiRequest<{ executed: boolean }>(ctx, {
      method: "PUT",
      url,
      body,
    });
    const result = {
      ok: true,
      scope: "user" as const,
      accountName: args.accountName,
      userId: args.userId,
      executed: res.executed,
    };
    outputData(ctx.json, result, (r) =>
      r.executed
        ? `Blocked user ${r.userId} in account ${r.accountName}.`
        : `User ${r.userId} in account ${r.accountName} was already blocked.`,
    );
    return;
  }

  const url = `${baseUrl}/mis/api/tenant/blockAccount`;
  if (ctx.dryRun) {
    const body = {
      accountName: args.accountName,
      tenantName: args.tenant ?? "default",
    };
    const plan = buildDryRunPlan("PUT", url, buildAuthHeaders(ctx, true), body);
    outputData(ctx.json, plan, formatDryRunHuman);
    return;
  }

  const tenantName = args.tenant ?? await lookupAccountTenant(ctx, baseUrl, args.accountName);
  const res = await apiRequest<{ executed: boolean; reason?: string }>(ctx, {
    method: "PUT",
    url,
    body: {
      accountName: args.accountName,
      tenantName,
    },
  });
  const result = {
    ok: true,
    scope: "account" as const,
    accountName: args.accountName,
    tenantName,
    executed: res.executed,
    ...(res.reason ? { reason: res.reason } : {}),
  };
  outputData(ctx.json, result, (r) =>
    r.executed
      ? `Blocked account ${r.accountName} (tenant: ${r.tenantName}).`
      : `Account ${r.accountName} was not blocked${r.reason ? ` (${r.reason})` : ""}.`,
  );
}

export async function handleAccountUnblock(ctx: ResolvedAdminContext, args: AccountBlockArgs): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);

  if (args.userId) {
    const url = `${baseUrl}/mis/api/users/unblockInAccount`;
    const body = {
      accountName: args.accountName,
      identityId: args.userId,
    };
    if (ctx.dryRun) {
      const plan = buildDryRunPlan("PUT", url, buildAuthHeaders(ctx, true), body);
      outputData(ctx.json, plan, formatDryRunHuman);
      return;
    }

    const res = await apiRequest<{ executed: boolean }>(ctx, {
      method: "PUT",
      url,
      body,
    });
    const result = {
      ok: true,
      scope: "user" as const,
      accountName: args.accountName,
      userId: args.userId,
      executed: res.executed,
    };
    outputData(ctx.json, result, (r) =>
      r.executed
        ? `Unblocked user ${r.userId} in account ${r.accountName}.`
        : `User ${r.userId} in account ${r.accountName} was already unblocked.`,
    );
    return;
  }

  const url = `${baseUrl}/mis/api/tenant/unblockAccount`;
  if (ctx.dryRun) {
    const body = {
      accountName: args.accountName,
      tenantName: args.tenant ?? "default",
    };
    const plan = buildDryRunPlan("PUT", url, buildAuthHeaders(ctx, true), body);
    outputData(ctx.json, plan, formatDryRunHuman);
    return;
  }

  const tenantName = args.tenant ?? await lookupAccountTenant(ctx, baseUrl, args.accountName);
  const res = await apiRequest<{ executed: boolean; reason?: string }>(ctx, {
    method: "PUT",
    url,
    body: {
      accountName: args.accountName,
      tenantName,
    },
  });
  const result = {
    ok: true,
    scope: "account" as const,
    accountName: args.accountName,
    tenantName,
    executed: res.executed,
    ...(res.reason ? { reason: res.reason } : {}),
  };
  outputData(ctx.json, result, (r) =>
    r.executed
      ? `Unblocked account ${r.accountName} (tenant: ${r.tenantName}).`
      : `Account ${r.accountName} was not unblocked${r.reason ? ` (${r.reason})` : ""}.`,
  );
}

export interface AccountWhitelistArgs {
  accountName?: string;
  remove?: boolean;
  list?: boolean;
  comment?: string;
  expires?: string;
}

export async function handleAccountWhitelist(ctx: ResolvedAdminContext, args: AccountWhitelistArgs): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);

  if (args.list) {
    const data = await apiRequest<GetWhitelistedAccountsResponse>(ctx, {
      method: "GET",
      url: `${baseUrl}/mis/api/tenant/accountWhitelist/getWhitelistedAccounts`,
    });
    outputData(ctx.json, data, (res) => {
      const table = formatTable(res.results, [
        { header: "ACCOUNT", value: (w) => w.accountName },
        { header: "OWNER", value: (w) => `${w.ownerId} (${w.ownerName})` },
        { header: "OPERATOR", value: (w) => w.operatorId },
        { header: "EXPIRES", value: (w) => w.expirationTime ?? "-" },
        { header: "COMMENT", value: (w) => w.comment || "-" },
      ], "No whitelisted accounts found.");
      return `${table}\nTotal: ${res.results.length}`;
    });
    return;
  }

  if (!args.accountName) {
    throw new ScowCliError({
      code: "MISSING_ARGUMENT",
      message: "accountName is required unless --list is specified.",
      exitCode: 2,
    });
  }

  if (args.remove) {
    const rawUrl = `${baseUrl}/mis/api/tenant/accountWhitelist/dewhitelistAccount`;
    const query = { accountName: args.accountName };
    if (ctx.dryRun) {
      const plan = buildDryRunPlan("DELETE", buildUrlWithQuery(rawUrl, query), buildAuthHeaders(ctx, false));
      outputData(ctx.json, plan, formatDryRunHuman);
      return;
    }

    await apiRequest<null>(ctx, {
      method: "DELETE",
      url: rawUrl,
      query,
    });

    const result = {
      ok: true,
      action: "removed" as const,
      accountName: args.accountName,
    };
    outputData(ctx.json, result, (r) => `Removed account ${r.accountName} from whitelist.`);
    return;
  }

  const expirationDate = args.expires ? new Date(args.expires) : new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
  if (Number.isNaN(expirationDate.getTime())) {
    throw new ScowCliError({
      code: "VALIDATION_ERROR",
      message: `Invalid --expires date-time: "${args.expires}". Use ISO-8601 format (e.g. 2027-12-31T23:59:59.000Z).`,
      exitCode: 2,
    });
  }

  const url = `${baseUrl}/mis/api/tenant/accountWhitelist/whitelistAccount`;
  const body = {
    accountName: args.accountName,
    comment: args.comment ?? "",
    expirationTime: expirationDate.toISOString(),
  };

  if (ctx.dryRun) {
    const plan = buildDryRunPlan("PUT", url, buildAuthHeaders(ctx, true), body);
    outputData(ctx.json, plan, formatDryRunHuman);
    return;
  }

  await apiRequest<null>(ctx, {
    method: "PUT",
    url,
    body,
  });

  const result = {
    ok: true,
    action: "added" as const,
    accountName: args.accountName,
    comment: body.comment,
    expirationTime: body.expirationTime,
  };
  outputData(ctx.json, result, (r) =>
    `Whitelisted account ${r.accountName} until ${r.expirationTime}.`,
  );
}

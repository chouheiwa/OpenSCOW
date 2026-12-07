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
  clearAuthFromConfigFile,
  normalizeBaseUrl,
  readConfigFile,
  writeConfigFile,
} from "src/admin/config";
import {
  apiRequest,
  buildAuthHeaders,
  buildDryRunPlan,
  performLogin,
  requireBaseUrl,
} from "src/admin/http";
import { formatDryRunHuman, outputData, ScowCliError } from "src/admin/output";
import { redactFormEntries } from "src/admin/redact";
import { ResolvedAdminContext, ValidateTokenUserInfo } from "src/admin/types";

export interface AuthLoginArgs {
  url?: string;
  username?: string;
  password?: string;
  otpCode?: string;
}

export async function handleAuthLogin(ctx: ResolvedAdminContext, args: AuthLoginArgs): Promise<void> {
  const rawUrl = args.url || ctx.baseUrl;
  if (!rawUrl) {
    throw new ScowCliError({
      code: "MISSING_BASE_URL",
      message: "Base URL is required. Pass --url <baseUrl> or set SCOW_URL.",
      exitCode: 2,
    });
  }
  const baseUrl = normalizeBaseUrl(rawUrl);

  const username = args.username || process.env.SCOW_USERNAME || ctx.username;
  if (!username) {
    throw new ScowCliError({
      code: "MISSING_USERNAME",
      message: "Username is required. Pass --username <user> or set SCOW_USERNAME.",
      exitCode: 2,
    });
  }

  const password = args.password ?? process.env.SCOW_PASSWORD;
  if (!password) {
    throw new ScowCliError({
      code: "MISSING_PASSWORD",
      message: "Password is required. Pass --password <pw> or set SCOW_PASSWORD.",
      exitCode: 2,
    });
  }

  const authUrl = `${baseUrl}/auth/public/auth`;
  const callbackUrl = `${baseUrl}/mis/api/auth/callback`;

  if (ctx.dryRun) {
    const formBody: Record<string, string> = {
      username,
      password,
      code: "",
      token: "",
      callbackUrl,
      ...(args.otpCode !== undefined ? { otpCode: args.otpCode } : {}),
    };
    const plan = buildDryRunPlan(
      "POST",
      authUrl,
      { "Content-Type": "application/x-www-form-urlencoded" },
      redactFormEntries(formBody),
      `Will follow 302 redirect to ${callbackUrl} and save session token to ${ctx.configPath} (mode 0600).`,
    );
    outputData(ctx.json, plan, formatDryRunHuman);
    return;
  }

  const { token } = await performLogin(baseUrl, username, password, args.otpCode);

  const existing = readConfigFile(ctx.configPath);
  writeConfigFile(ctx.configPath, {
    ...existing,
    baseUrl,
    username,
    token,
  });

  const result = {
    ok: true,
    baseUrl,
    username,
    configPath: ctx.configPath,
  };
  outputData(ctx.json, result, (r) =>
    `Logged in as ${r.username} at ${r.baseUrl}\nConfig saved to ${r.configPath} (mode 0600)`,
  );
}

export async function handleAuthStatus(ctx: ResolvedAdminContext): Promise<void> {
  if (!ctx.baseUrl || !ctx.token) {
    const statusResult = {
      authenticated: false,
      baseUrl: ctx.baseUrl ?? null,
      username: ctx.username ?? null,
      configPath: ctx.configPath,
      reason: !ctx.baseUrl ? "Base URL not configured" : "No session token found",
    };
    outputData(ctx.json, statusResult, (r) =>
      `Not authenticated (${r.reason}). Config path: ${r.configPath}`,
    );
    process.exitCode = 1;
    return;
  }

  try {
    const user = await apiRequest<ValidateTokenUserInfo>(ctx, {
      method: "GET",
      url: `${ctx.baseUrl}/mis/api/auth/validateToken`,
      query: { token: ctx.token },
      requireAuth: false,
    });

    const statusResult = {
      authenticated: true,
      baseUrl: ctx.baseUrl,
      username: user.identityId || ctx.username || null,
      configPath: ctx.configPath,
      user,
    };
    outputData(ctx.json, statusResult, (r) => [
      "Authenticated: yes",
      `Base URL:      ${r.baseUrl}`,
      `User:          ${r.user.identityId} (${r.user.name})`,
      `Tenant:        ${r.user.tenant}`,
      `Config Path:   ${r.configPath}`,
    ].join("\n"));
  } catch (err) {
    if (err instanceof ScowCliError && (err.status === 401 || err.status === 403)) {
      const statusResult = {
        authenticated: false,
        baseUrl: ctx.baseUrl,
        username: ctx.username ?? null,
        configPath: ctx.configPath,
        reason: "Session token is invalid or expired",
      };
      outputData(ctx.json, statusResult, (r) =>
        `Not authenticated (${r.reason}). Base URL: ${r.baseUrl}`,
      );
      process.exitCode = 1;
      return;
    }
    throw err;
  }
}

export interface AuthLogoutArgs {
  localOnly?: boolean;
}

export async function handleAuthLogout(ctx: ResolvedAdminContext, args: AuthLogoutArgs): Promise<void> {
  const localOnly = Boolean(args.localOnly);

  if (ctx.dryRun) {
    const baseUrl = ctx.baseUrl ? requireBaseUrl(ctx) : "<unconfigured>";
    const url = `${baseUrl}/mis/api/auth/logout`;
    const plan = buildDryRunPlan(
      "DELETE",
      url,
      buildAuthHeaders(ctx, false),
      undefined,
      localOnly
        ? `Local-only logout: will skip remote DELETE and remove stored token from ${ctx.configPath}.`
        : `Will call remote logout (if configured) and remove stored token from ${ctx.configPath}.`,
    );
    outputData(ctx.json, plan, formatDryRunHuman);
    return;
  }

  let remoteLogout: "ok" | "failed" | "skipped" = "skipped";
  if (!localOnly && ctx.baseUrl && ctx.token) {
    try {
      await apiRequest<null>(ctx, {
        method: "DELETE",
        url: `${ctx.baseUrl}/mis/api/auth/logout`,
        requireAuth: true,
      });
      remoteLogout = "ok";
    } catch {
      remoteLogout = "failed";
    }
  }

  const localCleared = clearAuthFromConfigFile(ctx.configPath);
  const result = {
    ok: true,
    remoteLogout,
    localCleared,
    configPath: ctx.configPath,
  };
  outputData(ctx.json, result, (r) =>
    `Logged out (remote: ${r.remoteLogout}, local config cleared: ${r.localCleared}).`,
  );
}

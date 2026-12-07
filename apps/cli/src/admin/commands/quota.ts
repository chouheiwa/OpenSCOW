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

import { resolveQuotaBase } from "src/admin/config";
import {
  apiRequest,
  buildAuthHeaders,
  buildDryRunPlan,
  requireBaseUrl,
} from "src/admin/http";
import { formatDryRunHuman, formatTable, outputData, ScowCliError } from "src/admin/output";
import {
  QuotaListResponse,
  QuotaSetResponse,
  QuotaSyncDefaultsResponse,
  ResolvedAdminContext,
} from "src/admin/types";

const USERNAME_PATTERN = /^[a-z][a-z0-9_-]{1,31}$/;
const MAX_QUOTA_GB = 4096;
const MAX_INODES = 50_000_000;

export interface QuotaSetArgs {
  userId: string;
  softGb: number;
  hardGb: number;
  inodeSoft: number;
  inodeHard: number;
}

export function validateQuotaSetArgs(args: QuotaSetArgs): void {
  if (!USERNAME_PATTERN.test(args.userId)) {
    throw new ScowCliError({
      code: "VALIDATION_ERROR",
      message: `Invalid userId "${args.userId}". Must match ^[a-z][a-z0-9_-]{1,31}$.`,
      exitCode: 2,
    });
  }

  if (!Number.isInteger(args.softGb) || !Number.isInteger(args.hardGb)) {
    throw new ScowCliError({
      code: "VALIDATION_ERROR",
      message: "softGb and hardGb must be integers.",
      exitCode: 2,
    });
  }

  if (args.softGb < 0 || args.softGb > MAX_QUOTA_GB || args.hardGb < 0 || args.hardGb > MAX_QUOTA_GB) {
    throw new ScowCliError({
      code: "VALIDATION_ERROR",
      message: `softGb and hardGb must be between 0 and ${MAX_QUOTA_GB}.`,
      exitCode: 2,
    });
  }

  const isUnlimited = args.softGb === 0 && args.hardGb === 0;
  const isBoundedValid = args.softGb > 0 && args.hardGb >= args.softGb;
  if (!isUnlimited && !isBoundedValid) {
    throw new ScowCliError({
      code: "VALIDATION_ERROR",
      message: `Invalid quota bounds (softGb=${args.softGb}, hardGb=${args.hardGb}). `
        + "Must be 0/0 (unlimited) or hardGb >= softGb > 0.",
      exitCode: 2,
    });
  }

  if (!Number.isInteger(args.inodeSoft) || !Number.isInteger(args.inodeHard)) {
    throw new ScowCliError({
      code: "VALIDATION_ERROR",
      message: "inodeSoft and inodeHard must be integers.",
      exitCode: 2,
    });
  }

  if (args.inodeSoft < 0 || args.inodeSoft > MAX_INODES || args.inodeHard < 0 || args.inodeHard > MAX_INODES) {
    throw new ScowCliError({
      code: "VALIDATION_ERROR",
      message: `inodeSoft and inodeHard must be between 0 and ${MAX_INODES}.`,
      exitCode: 2,
    });
  }

  if (args.inodeSoft > 0 && args.inodeHard < args.inodeSoft) {
    throw new ScowCliError({
      code: "VALIDATION_ERROR",
      message: `Invalid inode bounds (inodeSoft=${args.inodeSoft}, inodeHard=${args.inodeHard}). `
        + "When inodeSoft > 0, inodeHard must be >= inodeSoft.",
      exitCode: 2,
    });
  }
}

export async function handleQuotaList(ctx: ResolvedAdminContext): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);
  const quotaBase = resolveQuotaBase(baseUrl, ctx.quotaPath);
  const data = await apiRequest<QuotaListResponse>(ctx, {
    method: "GET",
    url: `${quotaBase}/api/quotas`,
  });

  outputData(ctx.json, data, (res) => {
    const sections: string[] = [];
    if (res.updatedAt) {
      sections.push(`Updated At: ${res.updatedAt}`);
    }
    if (res.disks && res.disks.length > 0) {
      sections.push("\nDisks:");
      sections.push(formatTable(res.disks, [
        { header: "PATH", value: (d) => d.path },
        { header: "TOTAL_GB", value: (d) => d.totalGb.toFixed(1) },
        { header: "USED_GB", value: (d) => d.usedGb.toFixed(1) },
        { header: "FREE_GB", value: (d) => d.freeGb.toFixed(1) },
        { header: "USED%", value: (d) => `${d.usedPercent.toFixed(1)}%` },
      ]));
    }
    sections.push("\nUsers:");
    sections.push(formatTable(res.users ?? [], [
      { header: "USER", value: (u) => u.username },
      { header: "NAME", value: (u) => u.name || "-" },
      { header: "ACCOUNTS", value: (u) => (u.accounts ?? []).join(",") || "-" },
      { header: "USED_GB", value: (u) => u.usedGb.toFixed(2) },
      { header: "SOFT_GB", value: (u) => String(u.softGb) },
      { header: "HARD_GB", value: (u) => String(u.hardGb) },
      { header: "BLK_STATUS", value: (u) => u.blockStatus || "-" },
      { header: "FILES", value: (u) => `${u.fileUsed}/${u.fileSoft}/${u.fileHard}` },
      { header: "INIT", value: (u) => (u.initialized ? "yes" : "no") },
    ], "No user quotas found."));
    return sections.join("\n");
  });
}

export async function handleQuotaSet(ctx: ResolvedAdminContext, args: QuotaSetArgs): Promise<void> {
  validateQuotaSetArgs(args);

  const baseUrl = requireBaseUrl(ctx);
  const quotaBase = resolveQuotaBase(baseUrl, ctx.quotaPath);
  const url = `${quotaBase}/api/quotas/set`;
  const body = {
    username: args.userId,
    softGb: args.softGb,
    hardGb: args.hardGb,
    inodeSoft: args.inodeSoft,
    inodeHard: args.inodeHard,
  };

  if (ctx.dryRun) {
    const plan = buildDryRunPlan("POST", url, buildAuthHeaders(ctx, true), body);
    outputData(ctx.json, plan, formatDryRunHuman);
    return;
  }

  const res = await apiRequest<QuotaSetResponse>(ctx, {
    method: "POST",
    url,
    body,
  });

  outputData(ctx.json, res, (r) => {
    const label = r.softGb === 0 && r.hardGb === 0 ? "unlimited (0/0 GB)" : `${r.softGb}/${r.hardGb} GB`;
    return `Set quota for ${r.username}: ${label} (inodes: ${args.inodeSoft}/${args.inodeHard}).`;
  });
}

export async function handleQuotaSyncDefaults(ctx: ResolvedAdminContext): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);
  const quotaBase = resolveQuotaBase(baseUrl, ctx.quotaPath);
  const url = `${quotaBase}/api/quotas/sync-defaults`;

  if (ctx.dryRun) {
    const plan = buildDryRunPlan("POST", url, buildAuthHeaders(ctx, false));
    outputData(ctx.json, plan, formatDryRunHuman);
    return;
  }

  const res = await apiRequest<QuotaSyncDefaultsResponse>(ctx, {
    method: "POST",
    url,
  });

  outputData(ctx.json, res, (r) => {
    const list = r.initialized ?? [];
    if (list.length === 0) {
      return "Quota defaults synced. No uninitialized users needed updates.";
    }
    return `Quota defaults synced. Initialized ${list.length} user(s): ${list.join(", ")}`;
  });
}

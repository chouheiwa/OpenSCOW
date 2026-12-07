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

import { apiRequest, requireBaseUrl } from "src/admin/http";
import { formatTable, outputData, ScowCliError } from "src/admin/output";
import { GetOperationLogsResponse, ResolvedAdminContext } from "src/admin/types";

const AUDIT_QUERY_TYPE_MAP: Record<string, number> = {
  user: 0,
  account: 1,
  tenant: 2,
  platform: 3,
};

const RESULT_LABELS: Record<number, string> = {
  0: "UNKNOWN",
  1: "SUCCESS",
  2: "FAIL",
};

export interface AuditListArgs {
  page: number;
  pageSize: number;
  type: string;
  operator?: string;
  account?: string;
  operationType?: string;
  startTime?: string;
  endTime?: string;
  sortBy?: string;
  sortOrder?: string;
}

export async function handleAuditList(ctx: ResolvedAdminContext, args: AuditListArgs): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);
  const queryType = AUDIT_QUERY_TYPE_MAP[args.type.toLowerCase()];
  if (queryType === undefined) {
    throw new ScowCliError({
      code: "VALIDATION_ERROR",
      message: `Invalid audit query type "${args.type}". Allowed: user, account, tenant, platform.`,
      exitCode: 2,
    });
  }

  if (args.type.toLowerCase() === "account" && !args.account) {
    throw new ScowCliError({
      code: "VALIDATION_ERROR",
      message: "--account is required when --type=account.",
      exitCode: 2,
    });
  }

  const data = await apiRequest<GetOperationLogsResponse>(ctx, {
    method: "GET",
    url: `${baseUrl}/mis/api/log/getOperationLog`,
    query: {
      type: queryType,
      operatorUserIds: args.operator ?? "",
      page: args.page,
      pageSize: args.pageSize,
      operationTargetAccountName: args.account,
      operationType: args.operationType,
      startTime: args.startTime,
      endTime: args.endTime,
      sortBy: args.sortBy,
      sortOrder: args.sortOrder,
    },
  });

  outputData(ctx.json, data, (res) => {
    const table = formatTable(res.results ?? [], [
      { header: "ID", value: (l) => String(l.operationLogId) },
      { header: "TIME", value: (l) => l.operationTime ?? "-" },
      { header: "OPERATOR", value: (l) => l.operatorUserId },
      { header: "IP", value: (l) => l.operatorIp || "-" },
      { header: "EVENT", value: (l) => String(l.operationEvent?.$case ?? l.customEventType ?? "-") },
      { header: "RESULT", value: (l) => RESULT_LABELS[l.operationResult] ?? String(l.operationResult) },
    ], "No audit logs found.");
    return `${table}\nPage ${args.page} (size ${args.pageSize}) | Total: ${res.totalCount}`;
  });
}

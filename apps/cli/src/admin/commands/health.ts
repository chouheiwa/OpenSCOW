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
  buildAuthHeaders,
  checkEndpointHealth,
  EndpointHealthResult,
  requireBaseUrl,
} from "src/admin/http";
import { formatTable, outputData } from "src/admin/output";
import { ResolvedAdminContext } from "src/admin/types";

export async function handleHealth(ctx: ResolvedAdminContext): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);
  const quotaBase = resolveQuotaBase(baseUrl, ctx.quotaPath);

  const rootPromise = checkEndpointHealth(`${baseUrl}/`);
  const misPromise = checkEndpointHealth(`${baseUrl}/mis`);
  const quotaPromise: Promise<EndpointHealthResult> = ctx.token
    ? checkEndpointHealth(`${quotaBase}/api/quotas`, {
      headers: buildAuthHeaders(ctx, false),
      expectExact200: true,
    })
    : Promise.resolve({
      status: "skipped",
      url: `${quotaBase}/api/quotas`,
      reason: "Not authenticated (run 'auth login' to include quota-admin check)",
    });

  const [root, mis, quotaAdmin] = await Promise.all([rootPromise, misPromise, quotaPromise]);

  const executed = [root, mis, quotaAdmin].filter((c) => c.status !== "skipped");
  const healthy = executed.every((c) => c.status === "ok");

  const result = {
    healthy,
    baseUrl,
    checks: {
      root,
      mis,
      quotaAdmin,
    },
  };

  outputData(ctx.json, result, (data) => {
    const rows = [
      { name: "root", ...data.checks.root },
      { name: "mis", ...data.checks.mis },
      { name: "quota-admin", ...data.checks.quotaAdmin },
    ];
    const table = formatTable(rows, [
      { header: "CHECK", value: (r) => r.name },
      { header: "STATUS", value: (r) => r.status.toUpperCase() },
      { header: "HTTP", value: (r) => (r.httpStatus !== undefined ? String(r.httpStatus) : "-") },
      { header: "LATENCY", value: (r) => (r.latencyMs !== undefined ? `${r.latencyMs}ms` : "-") },
      { header: "URL", value: (r) => r.url },
      { header: "DETAIL", value: (r) => r.reason ?? "-" },
    ]);
    return `Overall: ${data.healthy ? "HEALTHY" : "UNHEALTHY"}\n${table}`;
  });

  if (!healthy) {
    process.exitCode = 1;
  }
}

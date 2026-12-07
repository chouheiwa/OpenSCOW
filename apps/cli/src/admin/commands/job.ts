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
import { formatDryRunHuman, formatTable, outputData } from "src/admin/output";
import {
  GetRunningJobsResponse,
  GetSimpleClustersInfoResponse,
  ResolvedAdminContext,
  RunningJob,
} from "src/admin/types";

export interface JobListArgs {
  cluster?: string;
  user?: string;
  account?: string;
}

export async function handleJobList(ctx: ResolvedAdminContext, args: JobListArgs): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);

  let clusterIds: string[];
  if (args.cluster) {
    clusterIds = [args.cluster];
  } else {
    const clustersRes = await apiRequest<GetSimpleClustersInfoResponse>(ctx, {
      method: "GET",
      url: `${baseUrl}/mis/api/simpleClustersInfo`,
    });
    clusterIds = Object.keys(clustersRes.clustersInfo ?? {});
  }

  const allJobs: RunningJob[] = [];
  for (const cluster of clusterIds) {
    const res = await apiRequest<GetRunningJobsResponse>(ctx, {
      method: "GET",
      url: `${baseUrl}/mis/api/job/runningJobs`,
      query: {
        cluster,
        userId: args.user,
        accountName: args.account,
      },
    });
    for (const job of res.results ?? []) {
      allJobs.push({ ...job, cluster });
    }
  }

  const payload = {
    clusters: clusterIds,
    results: allJobs,
    totalCount: allJobs.length,
  };

  outputData(ctx.json, payload, (data) => {
    const table = formatTable(data.results, [
      { header: "CLUSTER", value: (j) => j.cluster ?? "-" },
      { header: "JOB_ID", value: (j) => j.jobId },
      { header: "USER", value: (j) => j.user },
      { header: "ACCOUNT", value: (j) => j.account },
      { header: "PARTITION", value: (j) => j.partition },
      { header: "STATE", value: (j) => j.state },
      { header: "GPUS", value: (j) => j.gpus || "0" },
      { header: "CORES", value: (j) => j.cores || "-" },
      { header: "TIME", value: (j) => j.runningTime || "-" },
      { header: "NAME", value: (j) => j.name },
    ], "No running jobs found.");
    return `${table}\nTotal: ${data.totalCount}`;
  });
}

export interface JobCancelArgs {
  cluster: string;
  jobId: string;
  user?: string;
}

export async function handleJobCancel(ctx: ResolvedAdminContext, args: JobCancelArgs): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);
  const rawUrl = `${baseUrl}/mis/api/job/cancelJob`;
  const query = {
    cluster: args.cluster,
    jobId: args.jobId,
  };

  if (ctx.dryRun) {
    const note = args.user
      ? `Target job user specified via --user: ${args.user} (OpenSCOW server resolves job owner automatically).`
      : undefined;
    const plan = buildDryRunPlan(
      "DELETE",
      buildUrlWithQuery(rawUrl, query),
      buildAuthHeaders(ctx, false),
      undefined,
      note,
    );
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
    cluster: args.cluster,
    jobId: args.jobId,
    ...(args.user ? { user: args.user } : {}),
  };
  outputData(ctx.json, result, (r) =>
    `Cancelled job ${r.jobId} on cluster ${r.cluster}${r.user ? ` (user: ${r.user})` : ""}.`,
  );
}

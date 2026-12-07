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

import { ClusterActivationStatus } from "@scow/config/build/type";
import { apiRequest, requireBaseUrl } from "src/admin/http";
import { formatTable, outputData } from "src/admin/output";
import {
  ClusterRuntimeInfo,
  GetClustersRuntimeInfoResponse,
  GetSimpleClustersInfoResponse,
  ResolvedAdminContext,
  SimpleClusterInfo,
} from "src/admin/types";

interface MergedClusterInfo {
  clusterId: string;
  displayName: string;
  priority: number | null;
  activationStatus: string;
  hpcEnabled: boolean | null;
  operatorId: string;
  operatorName: string;
  deactivationComment: string;
  updateTime: string;
}

function formatDisplayName(displayName?: string | Record<string, string>): string {
  if (!displayName) {
    return "-";
  }
  if (typeof displayName === "string") {
    return displayName;
  }
  if (typeof displayName.default === "string") {
    return displayName.default;
  }
  const firstVal = Object.values(displayName).find((v) => typeof v === "string");
  return firstVal ?? "-";
}

function formatActivationStatus(status?: number): string {
  if (status === ClusterActivationStatus.ACTIVATED) {
    return "ACTIVATED";
  }
  if (status === ClusterActivationStatus.DEACTIVATED) {
    return "DEACTIVATED";
  }
  return status === undefined ? "UNKNOWN" : String(status);
}

export async function handleClusterList(ctx: ResolvedAdminContext): Promise<void> {
  const baseUrl = requireBaseUrl(ctx);

  const [runtimeRes, simpleRes] = await Promise.all([
    apiRequest<GetClustersRuntimeInfoResponse>(ctx, {
      method: "GET",
      url: `${baseUrl}/mis/api/admin/getClustersRuntimeInfo`,
    }),
    apiRequest<GetSimpleClustersInfoResponse>(ctx, {
      method: "GET",
      url: `${baseUrl}/mis/api/simpleClustersInfo`,
    }),
  ]);

  const runtimeMap = new Map<string, ClusterRuntimeInfo>(
    (runtimeRes.results ?? []).map((c) => [c.clusterId, c]),
  );
  const simpleMap = new Map<string, SimpleClusterInfo>(
    Object.entries(simpleRes.clustersInfo ?? {}),
  );

  const clusterIds = Array.from(new Set([...simpleMap.keys(), ...runtimeMap.keys()]));
  const clusters: MergedClusterInfo[] = clusterIds
    .map((clusterId) => {
      const simple = simpleMap.get(clusterId);
      const runtime = runtimeMap.get(clusterId);
      return {
        clusterId,
        displayName: formatDisplayName(simple?.displayName),
        priority: simple?.priority ?? null,
        activationStatus: formatActivationStatus(runtime?.activationStatus),
        hpcEnabled: runtime?.hpcEnabled ?? null,
        operatorId: runtime?.operatorId ?? "",
        operatorName: runtime?.operatorName ?? "",
        deactivationComment: runtime?.deactivationComment ?? "",
        updateTime: runtime?.updateTime ?? "",
      };
    })
    .sort((a, b) => {
      const pa = a.priority ?? Number.MAX_SAFE_INTEGER;
      const pb = b.priority ?? Number.MAX_SAFE_INTEGER;
      if (pa !== pb) {
        return pa - pb;
      }
      return a.clusterId.localeCompare(b.clusterId);
    });

  const payload = {
    clusters,
    totalCount: clusters.length,
  };

  outputData(ctx.json, payload, (data) => {
    const table = formatTable(data.clusters, [
      { header: "CLUSTER_ID", value: (c) => c.clusterId },
      { header: "DISPLAY_NAME", value: (c) => c.displayName },
      { header: "PRIORITY", value: (c) => (c.priority !== null ? String(c.priority) : "-") },
      { header: "STATUS", value: (c) => c.activationStatus },
      { header: "HPC", value: (c) => (c.hpcEnabled === null ? "-" : c.hpcEnabled ? "yes" : "no") },
      { header: "COMMENT", value: (c) => c.deactivationComment || "-" },
    ], "No clusters found.");
    return `${table}\nTotal: ${data.totalCount}`;
  });
}

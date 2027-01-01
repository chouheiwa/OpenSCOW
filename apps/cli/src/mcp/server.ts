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

import readline from "readline";
import { parseGpuIndices, parseSizeToMb } from "src/admin/commands/gpu";
import { resolveQuotaBase } from "src/admin/config";
import {
  apiRequest,
  buildAuthHeaders,
  buildDryRunPlan,
  RequestOptions,
  requireBaseUrl,
} from "src/admin/http";
import { ResolvedAdminContext } from "src/admin/types";

export const MCP_PROTOCOL_VERSION = "2024-11-05";

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export type ApiRequesterFn = <T>(ctx: ResolvedAdminContext, options: RequestOptions) => Promise<T>;

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "gpu_status",
    description:
      "Query authoritative shadow-aware GPU telemetry across OpenSCOW cluster nodes "
      + "(Slurm jobs, Docker containers, bare host processes, hardware faults, "
      + "host RAM, disk headroom, and shared cache env).",
    inputSchema: {
      type: "object",
      properties: {
        cluster: { type: "string", description: "Target cluster ID (optional; defaults to configured cluster)" },
        nodeName: { type: "string", description: "Filter telemetry to a single GPU node name" },
        forceRefresh: { type: "boolean", description: "Bypass short TTL telemetry cache" },
      },
    },
  },
  {
    name: "gpu_recommend",
    description:
      "Run the 4-Dimensional Smart GPU Recommender (health/policy filter, VRAM/architecture fit, "
      + "host RAM/disk/user-quota safety margins, cost/utilization balance) "
      + "and return compliant env vars and launch snippet.",
    inputSchema: {
      type: "object",
      required: ["vram", "gpus"],
      properties: {
        cluster: { type: "string", description: "Target cluster ID" },
        vram: { type: "string", description: "Required VRAM per GPU, e.g. '24G', '16GB', '12288M'" },
        gpus: { type: "integer", minimum: 1, maximum: 64, description: "Number of GPUs required" },
        mode: { type: "string", enum: ["slurm", "container"], default: "slurm", description: "Launch snippet mode" },
        preferredArchitecture: { type: "string", description: "Preferred GPU model substring, e.g. '4090', 'A100'" },
        minHostRam: { type: "string", description: "Optional minimum host RAM, e.g. '32G'" },
        minDataDiskGb: { type: "number", description: "Optional minimum free data disk in GiB" },
        preferNode: { type: "string", description: "Optional preferred node name" },
      },
    },
  },
  {
    name: "gpu_doctor",
    description:
      "Run read-only GPU governance & health audit (Xid/PCI rev ff hardware faults, sustained idle-holding alerts, "
      + "protected service baseline health, root/data disk & RAM safety margins, and lease hygiene). Never auto-kills.",
    inputSchema: {
      type: "object",
      properties: {
        cluster: { type: "string", description: "Target cluster ID" },
        nodeName: { type: "string", description: "Optional single node filter" },
      },
    },
  },
  {
    name: "gpu_lease_list",
    description: "List lightweight GPU leases and FIFO/priority queue status.",
    inputSchema: {
      type: "object",
      properties: {
        cluster: { type: "string", description: "Target cluster ID" },
        nodeName: { type: "string", description: "Optional node filter" },
        status: {
          type: "string",
          enum: ["queued", "active", "releasing", "released", "expired", "cancelled"],
          description: "Optional status filter",
        },
        requesterUserId: { type: "string", description: "Optional requester user ID filter" },
      },
    },
  },
  {
    name: "gpu_lease_request",
    description:
      "Request a lightweight GPU lease for an interactive container or exclusive reservation. "
      + "Automatically inherits OpenSCOW LDAP auth and audit logging. Supports dryRun preview.",
    inputSchema: {
      type: "object",
      required: ["nodeName", "gpuIndices", "purpose"],
      properties: {
        cluster: { type: "string", description: "Target cluster ID" },
        nodeName: { type: "string", description: "Target GPU node name" },
        gpuIndices: {
          oneOf: [
            { type: "string", description: "Comma-separated GPU indices, e.g. '0,1'" },
            { type: "array", items: { type: "integer", minimum: 0 } },
          ],
        },
        purpose: { type: "string", description: "Workload description" },
        workloadMode: {
          type: "string",
          enum: ["container", "slurm", "exclusive"],
          default: "container",
        },
        durationMinutes: { type: "integer", minimum: 15, maximum: 10080 },
        yieldWilling: { type: "boolean", description: "Whether workload honors YIELD_GPU.flag" },
        yieldFlagPath: { type: "string" },
        dryRun: { type: "boolean", description: "Preview planned HTTP request without mutating state" },
      },
    },
  },
  {
    name: "gpu_lease_release",
    description:
      "Release a GPU lease with the Zero-Residue Release Gate (verifies 0 remaining compute PIDs on assigned GPUs). "
      + "Admin forceOverride requires an explicit overrideReason and never kills running processes.",
    inputSchema: {
      type: "object",
      required: ["leaseId"],
      properties: {
        leaseId: { type: "string", description: "Lease identifier, e.g. lease-a1b2c3d4" },
        forceOverride: { type: "boolean", description: "Admin-only override when residue remains" },
        overrideReason: { type: "string", description: "Mandatory written audit reason when forceOverride=true" },
        dryRun: { type: "boolean", description: "Preview planned HTTP request without mutating state" },
      },
    },
  },
  {
    name: "gpu_lease_cancel",
    description: "Cancel a queued GPU lease.",
    inputSchema: {
      type: "object",
      required: ["leaseId"],
      properties: {
        leaseId: { type: "string", description: "Lease identifier" },
        reason: { type: "string", description: "Optional cancellation reason" },
        dryRun: { type: "boolean", description: "Preview planned HTTP request without mutating state" },
      },
    },
  },
  {
    name: "gpu_lease_audit",
    description: "Inspect immutable GPU lease audit trail entries.",
    inputSchema: {
      type: "object",
      properties: {
        leaseId: { type: "string" },
        cluster: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 200 },
      },
    },
  },
  {
    name: "storage_quota_status",
    description: "Check disk headroom and user storage quotas via OpenSCOW authenticated quota API.",
    inputSchema: {
      type: "object",
      properties: {
        cluster: { type: "string", description: "Optional cluster ID for MIS native storage quota endpoint" },
      },
    },
  },
];

async function executeMcpTool(
  toolName: string,
  rawArgs: Record<string, unknown>,
  ctx: ResolvedAdminContext,
  requester: ApiRequesterFn,
): Promise<unknown> {
  const baseUrl = requireBaseUrl(ctx);
  const args = rawArgs ?? {};

  switch (toolName) {
    case "gpu_status": {
      return await requester(ctx, {
        method: "GET",
        url: `${baseUrl}/mis/api/gpu/status`,
        query: {
          cluster: typeof args.cluster === "string" ? args.cluster : undefined,
          nodeName: typeof args.nodeName === "string" ? args.nodeName : undefined,
          forceRefresh: args.forceRefresh === true ? true : undefined,
        },
      });
    }

    case "gpu_recommend": {
      const vramMb = parseSizeToMb(
        typeof args.vram === "string" || typeof args.vram === "number" ? args.vram : "16G",
        "vram",
      );
      const gpuCount = typeof args.gpus === "number" ? args.gpus : 1;
      const mode = args.mode === "container" ? "container" : "slurm";
      const minHostRamMb = typeof args.minHostRam === "string" || typeof args.minHostRam === "number"
        ? parseSizeToMb(args.minHostRam, "minHostRam")
        : undefined;

      return await requester(ctx, {
        method: "POST",
        url: `${baseUrl}/mis/api/gpu/recommend`,
        body: {
          cluster: typeof args.cluster === "string" ? args.cluster : undefined,
          vramMb,
          gpuCount,
          mode,
          preferredArchitecture: typeof args.preferredArchitecture === "string"
            ? args.preferredArchitecture
            : undefined,
          minHostRamMb,
          minDataDiskGb: typeof args.minDataDiskGb === "number" ? args.minDataDiskGb : undefined,
          preferNode: typeof args.preferNode === "string" ? args.preferNode : undefined,
        },
      });
    }

    case "gpu_doctor": {
      return await requester(ctx, {
        method: "GET",
        url: `${baseUrl}/mis/api/gpu/doctor`,
        query: {
          cluster: typeof args.cluster === "string" ? args.cluster : undefined,
          nodeName: typeof args.nodeName === "string" ? args.nodeName : undefined,
        },
      });
    }

    case "gpu_lease_list": {
      return await requester(ctx, {
        method: "GET",
        url: `${baseUrl}/mis/api/gpu/leases`,
        query: {
          cluster: typeof args.cluster === "string" ? args.cluster : undefined,
          nodeName: typeof args.nodeName === "string" ? args.nodeName : undefined,
          status: typeof args.status === "string" ? args.status : undefined,
          requesterUserId: typeof args.requesterUserId === "string" ? args.requesterUserId : undefined,
        },
      });
    }

    case "gpu_lease_request": {
      const indices = Array.isArray(args.gpuIndices)
        ? (args.gpuIndices as number[]).filter((n) => Number.isInteger(n) && n >= 0)
        : parseGpuIndices(String(args.gpuIndices ?? ""));
      const url = `${baseUrl}/mis/api/gpu/leases/request`;
      const body = {
        cluster: typeof args.cluster === "string" ? args.cluster : undefined,
        nodeName: String(args.nodeName ?? ""),
        gpuIndices: indices,
        purpose: String(args.purpose ?? ""),
        workloadMode: args.workloadMode === "slurm" || args.workloadMode === "exclusive"
          ? args.workloadMode
          : "container",
        durationMinutes: typeof args.durationMinutes === "number" ? args.durationMinutes : undefined,
        yieldWilling: Boolean(args.yieldWilling),
        yieldFlagPath: typeof args.yieldFlagPath === "string" ? args.yieldFlagPath : undefined,
      };
      if (args.dryRun === true || ctx.dryRun) {
        return buildDryRunPlan("POST", url, buildAuthHeaders(ctx, true), body);
      }
      return await requester(ctx, { method: "POST", url, body });
    }

    case "gpu_lease_release": {
      const forceOverride = Boolean(args.forceOverride);
      const overrideReason = typeof args.overrideReason === "string" ? args.overrideReason : undefined;
      if (forceOverride && !overrideReason?.trim()) {
        throw new Error("overrideReason is required when forceOverride is true.");
      }
      const url = `${baseUrl}/mis/api/gpu/leases/release`;
      const body = {
        leaseId: String(args.leaseId ?? ""),
        forceOverride,
        overrideReason,
      };
      if (args.dryRun === true || ctx.dryRun) {
        return buildDryRunPlan("POST", url, buildAuthHeaders(ctx, true), body);
      }
      return await requester(ctx, { method: "POST", url, body });
    }

    case "gpu_lease_cancel": {
      const url = `${baseUrl}/mis/api/gpu/leases/cancel`;
      const body = {
        leaseId: String(args.leaseId ?? ""),
        reason: typeof args.reason === "string" ? args.reason : undefined,
      };
      if (args.dryRun === true || ctx.dryRun) {
        return buildDryRunPlan("POST", url, buildAuthHeaders(ctx, true), body);
      }
      return await requester(ctx, { method: "POST", url, body });
    }

    case "gpu_lease_audit": {
      return await requester(ctx, {
        method: "GET",
        url: `${baseUrl}/mis/api/gpu/leases/audit`,
        query: {
          leaseId: typeof args.leaseId === "string" ? args.leaseId : undefined,
          cluster: typeof args.cluster === "string" ? args.cluster : undefined,
          limit: typeof args.limit === "number" ? args.limit : undefined,
        },
      });
    }

    case "storage_quota_status": {
      if (typeof args.cluster === "string" && args.cluster.trim()) {
        return await requester(ctx, {
          method: "GET",
          url: `${baseUrl}/mis/api/admin/storageQuota/list`,
          query: { cluster: args.cluster.trim() },
        });
      }
      const quotaBase = resolveQuotaBase(baseUrl, ctx.quotaPath);
      return await requester(ctx, {
        method: "GET",
        url: `${quotaBase}/api/quotas`,
      });
    }

    default:
      throw new Error(`Unknown MCP tool "${toolName}".`);
  }
}

/**
 * Pure JSON-RPC 2.0 MCP message handler suitable for stdio, HTTP bridge, and offline unit tests.
 */
export async function handleMcpJsonRpcRequest(
  req: JsonRpcRequest,
  ctx: ResolvedAdminContext,
  requester: ApiRequesterFn = apiRequest,
): Promise<JsonRpcResponse | null> {
  const id = req.id ?? null;

  if (req.method === "notifications/initialized" || req.method.startsWith("notifications/")) {
    return null;
  }

  try {
    switch (req.method) {
      case "initialize":
        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {
              tools: {},
            },
            serverInfo: {
              name: "openscow-gpu-governance-mcp",
              version: "1.0.0",
            },
          },
        };

      case "ping":
        return { jsonrpc: "2.0", id, result: {} };

      case "tools/list":
        return {
          jsonrpc: "2.0",
          id,
          result: {
            tools: MCP_TOOLS,
          },
        };

      case "tools/call": {
        const params = req.params ?? {};
        const name = typeof params.name === "string" ? params.name : "";
        const toolArgs = (params.arguments && typeof params.arguments === "object")
          ? (params.arguments as Record<string, unknown>)
          : {};
        if (!name) {
          return {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: "Missing tool name in tools/call params." },
          };
        }
        try {
          const data = await executeMcpTool(name, toolArgs, ctx, requester);
          return {
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: JSON.stringify(data, null, 2),
                },
              ],
              structuredContent: data,
              isError: false,
            },
          };
        } catch (toolErr) {
          const msg = toolErr instanceof Error ? toolErr.message : String(toolErr);
          return {
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({ ok: false, error: msg }),
                },
              ],
              isError: true,
            },
          };
        }
      }

      default:
        return {
          jsonrpc: "2.0",
          id,
          error: {
            code: -32601,
            message: `Method not found: ${req.method}`,
          },
        };
    }
  } catch (err) {
    return {
      jsonrpc: "2.0",
      id,
      error: {
        code: -32603,
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

/**
 * Start newline-delimited JSON-RPC 2.0 MCP server on stdio.
 */
export function startMcpStdioServer(
  ctx: ResolvedAdminContext,
  requester: ApiRequesterFn = apiRequest,
): void {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on("line", (rawLine) => {
    const line = rawLine.trim();
    if (!line) {
      return;
    }
    let parsed: JsonRpcRequest;
    try {
      parsed = JSON.parse(line) as JsonRpcRequest;
    } catch {
      const errResp: JsonRpcResponse = {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error: invalid JSON" },
      };
      process.stdout.write(`${JSON.stringify(errResp)}\n`);
      return;
    }

    void handleMcpJsonRpcRequest(parsed, ctx, requester).then((resp) => {
      if (resp) {
        process.stdout.write(`${JSON.stringify(resp)}\n`);
      }
    });
  });
}

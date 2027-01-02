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

import http from "http";
import { AddressInfo } from "net";
import { runAdminCli } from "src/admin";
import { parseGpuIndices, parseSizeToMb } from "src/admin/commands/gpu";
import { REDACTED } from "src/admin/redact";
import { ResolvedAdminContext } from "src/admin/types";
import { handleMcpJsonRpcRequest, MCP_PROTOCOL_VERSION, McpToolDefinition } from "src/mcp/server";

interface RecordedRequest {
  method: string;
  pathname: string;
  query: Record<string, string>;
  headers: http.IncomingHttpHeaders;
  bodyJson?: unknown;
}

const VALID_TOKEN = "scow_gpu_test_token_123456";

async function invokeCli(args: string[], baseUrl: string): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
}> {
  let stdout = "";
  let stderr = "";
  const origStdoutWrite = process.stdout.write.bind(process.stdout);
  const origStderrWrite = process.stderr.write.bind(process.stderr);
  const origExitCode = process.exitCode;

  process.stdout.write = ((chunk: string | Uint8Array) => {
    stdout += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf-8");
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => {
    stderr += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf-8");
    return true;
  }) as typeof process.stderr.write;

  try {
    const exitCode = await runAdminCli(
      ["--url", baseUrl, "--token", VALID_TOKEN, ...args],
      { scriptName: "labctl", version: "1.6.4", exitProcess: false },
    );
    return { exitCode, stdout, stderr };
  } finally {
    process.stdout.write = origStdoutWrite;
    process.stderr.write = origStderrWrite;
    process.exitCode = origExitCode;
  }
}

describe("labctl gpu CLI & thin MCP adapter", () => {
  let server: http.Server;
  let baseUrl: string;
  let requests: RecordedRequest[] = [];
  let doctorStatus = "degraded";
  let releaseBlocked = false;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const rawBody = Buffer.concat(chunks).toString("utf-8");
        const parsedUrl = new URL(req.url || "/", "http://127.0.0.1");
        const query: Record<string, string> = {};
        parsedUrl.searchParams.forEach((v, k) => { query[k] = v; });
        let bodyJson: unknown;
        if (rawBody.trim()) {
          try { bodyJson = JSON.parse(rawBody); } catch { bodyJson = rawBody; }
        }
        requests.push({
          method: req.method || "GET",
          pathname: parsedUrl.pathname,
          query,
          headers: req.headers,
          bodyJson,
        });

        res.setHeader("Content-Type", "application/json");

        if (parsedUrl.pathname === "/mis/api/gpu/status") {
          res.end(JSON.stringify({
            enabled: true,
            cluster: query.cluster || "hpc01",
            collectedAt: "2027-01-01T12:00:00.000Z",
            summary: {
              totalNodes: 1,
              reachableNodes: 1,
              totalGpus: 2,
              idleGpus: 1,
              slurmGpus: 0,
              dockerGpus: 1,
              hostGpus: 0,
              faultedGpus: 0,
              idleWarningGpus: 0,
              activeLeases: 1,
              queuedLeases: 0,
            },
            nodes: [
              {
                nodeName: "gpu01",
                host: "10.0.0.10",
                partition: "gpu",
                costWeight: 1,
                reachable: true,
                errorMessage: "",
                collectedAt: "2027-01-01T12:00:00.000Z",
                hostRamTotalMb: 262144,
                hostRamAvailableMb: 184320,
                hostRamBelowMargin: false,
                disks: [
                  {
                    mountPoint: "/",
                    filesystem: "/dev/nvme0n1p2",
                    totalBytes: 500 * 1024 ** 3,
                    usedBytes: 150 * 1024 ** 3,
                    availableBytes: 350 * 1024 ** 3,
                    usePercent: 30,
                    isRoot: true,
                    isDataMount: false,
                    belowSafetyMargin: false,
                    safetyMarginGb: 20,
                  },
                ],
                gpus: [
                  {
                    index: 0,
                    uuid: "GPU-0",
                    name: "NVIDIA GeForce RTX 4090",
                    pciBusId: "0000:17:00.0",
                    memoryUsedMb: 16,
                    memoryTotalMb: 24564,
                    memoryFreeMb: 24548,
                    utilizationGpuPercent: 0,
                    utilizationMemoryPercent: 0,
                    temperatureC: 34,
                    powerDrawW: 22,
                    powerLimitW: 450,
                    ownershipClass: "idle",
                    ownerUser: "",
                    ownerDisplayName: "",
                    slurmJobId: "",
                    slurmPartition: "",
                    containerName: "",
                    containerImage: "",
                    isProtected: false,
                    idleWarning: false,
                    idleHoldingMinutes: 0,
                    faultReason: "",
                    activeLeaseId: "",
                    activeLeaseUser: "",
                    processes: [],
                  },
                  {
                    index: 1,
                    uuid: "GPU-1",
                    name: "NVIDIA GeForce RTX 4090",
                    pciBusId: "0000:3b:00.0",
                    memoryUsedMb: 20000,
                    memoryTotalMb: 24564,
                    memoryFreeMb: 4564,
                    utilizationGpuPercent: 88,
                    utilizationMemoryPercent: 80,
                    temperatureC: 70,
                    powerDrawW: 360,
                    powerLimitW: 450,
                    ownershipClass: "docker_container",
                    ownerUser: "bob",
                    ownerDisplayName: "Bob",
                    slurmJobId: "",
                    slurmPartition: "",
                    containerName: "/Others-Training",
                    containerImage: "pytorch:2.4",
                    isProtected: true,
                    idleWarning: false,
                    idleHoldingMinutes: 0,
                    faultReason: "",
                    activeLeaseId: "lease-001",
                    activeLeaseUser: "bob",
                    processes: [],
                  },
                ],
                hardwareFaults: [],
                protectedServices: [],
              },
            ],
            protectedPatterns: ["scow-*", "/Others-Training"],
          }));
          return;
        }

        if (parsedUrl.pathname === "/mis/api/gpu/recommend") {
          const b = bodyJson as Record<string, unknown>;
          res.end(JSON.stringify({
            enabled: true,
            cluster: "hpc01",
            mode: b.mode,
            best: {
              nodeName: "gpu01",
              host: "10.0.0.10",
              partition: "gpu",
              recommendedGpuIndices: [0],
              cudaVisibleDevices: "0",
              forbiddenGpuIndices: [1],
              gpuModel: "NVIDIA GeForce RTX 4090",
              minFreeVramMb: 24564,
              hostRamAvailableMb: 184320,
              dataDiskFreeGb: 3000,
              rootDiskFreeGb: 350,
              ompNumThreads: 4,
              mklNumThreads: 4,
              scoreBreakdown: {
                healthPolicyScore: 33.5,
                vramArchScore: 25,
                ramDiskQuotaScore: 25,
                costBalanceScore: 11.5,
                totalScore: 95,
              },
              envVars: {
                CUDA_VISIBLE_DEVICES: "0",
                OMP_NUM_THREADS: "4",
                MKL_NUM_THREADS: "4",
                HF_HOME: "/mnt/storage/datasets/hf_cache",
              },
              launchSnippet: "docker run --gpus '\"device=0\"' ...",
              warnings: ["Avoid GPU index(es) [1] on gpu01."],
              reasons: ["Selected 1 GPU(s) [0]"],
            },
            candidates: [],
            rejectedNodes: [],
            warnings: [],
          }));
          return;
        }

        if (parsedUrl.pathname === "/mis/api/gpu/doctor") {
          res.end(JSON.stringify({
            enabled: true,
            cluster: "hpc01",
            checkedAt: "2027-01-01T12:00:00.000Z",
            overallStatus: doctorStatus,
            criticalCount: doctorStatus === "critical" ? 1 : 0,
            warningCount: 1,
            infoCount: 0,
            findings: [
              {
                severity: doctorStatus === "critical" ? "critical" : "warning",
                category: doctorStatus === "critical" ? "hardware_fault" : "idle_holding",
                nodeName: "gpu01",
                gpuIndex: 1,
                subject: "test",
                message: "Sample finding",
                recommendation: "Check safely",
                protectedService: false,
              },
            ],
            summary: {
              totalNodes: 1,
              reachableNodes: 1,
              totalGpus: 2,
              idleGpus: 1,
              slurmGpus: 0,
              dockerGpus: 1,
              hostGpus: 0,
              faultedGpus: 0,
              idleWarningGpus: 1,
              activeLeases: 1,
              queuedLeases: 0,
            },
          }));
          return;
        }

        if (parsedUrl.pathname === "/mis/api/gpu/leases") {
          res.end(JSON.stringify({
            cluster: "hpc01",
            leases: [
              {
                leaseId: "lease-001",
                cluster: "hpc01",
                nodeName: "gpu01",
                gpuIndices: [1],
                requesterUserId: "bob",
                requesterName: "Bob",
                accountName: "",
                purpose: "Training",
                workloadMode: "container",
                status: "active",
                priority: 0,
                durationMinutes: 240,
                yieldWilling: true,
                yieldFlagPath: "/tmp/YIELD_GPU_bob.flag",
                createdAt: "2027-01-01T10:00:00.000Z",
                activatedAt: "2027-01-01T10:00:00.000Z",
                expiresAt: "2027-01-01T14:00:00.000Z",
                releasedAt: "",
                releaseResidueChecked: false,
                releaseOverrideBy: "",
                releaseOverrideReason: "",
                queuePosition: 0,
              },
            ],
          }));
          return;
        }

        if (parsedUrl.pathname === "/mis/api/gpu/leases/request") {
          const b = bodyJson as Record<string, unknown>;
          res.end(JSON.stringify({
            lease: {
              leaseId: "lease-new99",
              cluster: "hpc01",
              nodeName: b.nodeName,
              gpuIndices: b.gpuIndices,
              requesterUserId: "alice",
              requesterName: "Alice",
              accountName: "",
              purpose: b.purpose,
              workloadMode: b.workloadMode,
              status: "active",
              priority: 0,
              durationMinutes: 240,
              yieldWilling: Boolean(b.yieldWilling),
              yieldFlagPath: "",
              createdAt: "2027-01-01T12:00:00.000Z",
              activatedAt: "2027-01-01T12:00:00.000Z",
              expiresAt: "2027-01-01T16:00:00.000Z",
              releasedAt: "",
              releaseResidueChecked: false,
              releaseOverrideBy: "",
              releaseOverrideReason: "",
              queuePosition: 0,
            },
            warnings: [],
          }));
          return;
        }

        if (parsedUrl.pathname === "/mis/api/gpu/leases/release") {
          const b = bodyJson as Record<string, unknown>;
          res.end(JSON.stringify({
            released: !releaseBlocked,
            lease: {
              leaseId: b.leaseId,
              cluster: "hpc01",
              nodeName: "gpu01",
              gpuIndices: [0],
              requesterUserId: "alice",
              requesterName: "Alice",
              accountName: "",
              purpose: "Training",
              workloadMode: "container",
              status: releaseBlocked ? "releasing" : "released",
              priority: 0,
              durationMinutes: 240,
              yieldWilling: false,
              yieldFlagPath: "",
              createdAt: "2027-01-01T12:00:00.000Z",
              activatedAt: "2027-01-01T12:00:00.000Z",
              expiresAt: "2027-01-01T16:00:00.000Z",
              releasedAt: releaseBlocked ? "" : "2027-01-01T12:30:00.000Z",
              releaseResidueChecked: !releaseBlocked,
              releaseOverrideBy: "",
              releaseOverrideReason: "",
              queuePosition: 0,
            },
            remainingProcesses: releaseBlocked ? [{ pid: 9999, usedMemoryMb: 4096, username: "alice" }] : [],
            message: releaseBlocked ? "Zero-residue check blocked release: PID 9999 active." : "Released cleanly.",
            promotedLeaseIds: releaseBlocked ? [] : ["lease-next1"],
          }));
          return;
        }

        if (parsedUrl.pathname === "/mis/api/gpu/leases/cancel") {
          const b = bodyJson as Record<string, unknown>;
          res.end(JSON.stringify({
            lease: {
              leaseId: b.leaseId,
              cluster: "hpc01",
              nodeName: "gpu01",
              gpuIndices: [0],
              requesterUserId: "alice",
              requesterName: "Alice",
              accountName: "",
              purpose: "",
              workloadMode: "container",
              status: "cancelled",
              priority: 0,
              durationMinutes: 240,
              yieldWilling: false,
              yieldFlagPath: "",
              createdAt: "2027-01-01T12:00:00.000Z",
              activatedAt: "",
              expiresAt: "",
              releasedAt: "2027-01-01T12:01:00.000Z",
              releaseResidueChecked: false,
              releaseOverrideBy: "",
              releaseOverrideReason: "",
              queuePosition: 0,
            },
            promotedLeaseIds: [],
          }));
          return;
        }

        if (parsedUrl.pathname === "/mis/api/gpu/leases/audit") {
          res.end(JSON.stringify({
            entries: [
              {
                id: 1,
                leaseId: "lease-001",
                cluster: "hpc01",
                action: "activated",
                actorUserId: "bob",
                actorRole: "user",
                details: "{}",
                createdAt: "2027-01-01T10:00:00.000Z",
              },
            ],
          }));
          return;
        }

        if (parsedUrl.pathname === "/mis/api/admin/storageQuota/list") {
          res.end(JSON.stringify({ cluster: "hpc01", mountPoint: "/mnt/storage", disks: [], users: []}));
          return;
        }

        res.statusCode = 404;
        res.end(JSON.stringify({ code: "NOT_FOUND", message: parsedUrl.pathname }));
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    requests = [];
    doctorStatus = "degraded";
    releaseBlocked = false;
  });

  it("parses human VRAM sizes and GPU index lists accurately", () => {
    expect(parseSizeToMb("24G")).toBe(24576);
    expect(parseSizeToMb("16GiB")).toBe(16384);
    expect(parseSizeToMb("12288M")).toBe(12288);
    expect(parseSizeToMb("1T")).toBe(1048576);
    expect(parseGpuIndices("2, 0, 2, 1")).toEqual([0, 1, 2]);
    expect(() => parseSizeToMb("bad-size")).toThrow();
    expect(() => parseGpuIndices("0,abc")).toThrow();
  });

  it("runs labctl gpu status, recommend, doctor, and lease subcommands", async () => {
    const statusRes = await invokeCli(["gpu", "status", "--json"], baseUrl);
    expect(statusRes.exitCode).toBe(0);
    const statusJson = JSON.parse(statusRes.stdout);
    expect(statusJson.summary.dockerGpus).toBe(1);
    expect(requests[0].headers.cookie).toBe(`SCOW_USER=${VALID_TOKEN}`);

    const recRes = await invokeCli(
      ["gpu", "recommend", "--vram", "20G", "--gpus", "1", "--for", "container", "--json"],
      baseUrl,
    );
    expect(recRes.exitCode).toBe(0);
    const recJson = JSON.parse(recRes.stdout);
    expect(recJson.best.cudaVisibleDevices).toBe("0");
    expect(requests[1].bodyJson).toMatchObject({ vramMb: 20480, gpuCount: 1, mode: "container" });

    // Doctor exits 0 when degraded, 1 when critical
    const docWarn = await invokeCli(["gpu", "doctor", "--json"], baseUrl);
    expect(docWarn.exitCode).toBe(0);
    doctorStatus = "critical";
    const docCrit = await invokeCli(["gpu", "doctor", "--json"], baseUrl);
    expect(docCrit.exitCode).toBe(1);

    // Lease request with --dry-run redacts cookie and sends zero HTTP write requests
    const reqCountBefore = requests.length;
    const dryRes = await invokeCli(
      ["gpu", "lease", "request", "--node", "gpu01", "--gpus", "0,1", "--purpose", "test", "--dry-run", "--json"],
      baseUrl,
    );
    expect(dryRes.exitCode).toBe(0);
    expect(requests.length).toBe(reqCountBefore);
    const dryPlan = JSON.parse(dryRes.stdout);
    expect(dryPlan.dryRun).toBe(true);
    expect(dryPlan.headers.Cookie).toBe(`SCOW_USER=${REDACTED}`);

    // Lease release blocked by zero-residue check returns exit code 1
    releaseBlocked = true;
    const blockedRes = await invokeCli(["gpu", "lease", "release", "lease-001", "--json"], baseUrl);
    expect(blockedRes.exitCode).toBe(1);
    expect(JSON.parse(blockedRes.stdout).released).toBe(false);

    // Lease release clean succeeds with exit code 0
    releaseBlocked = false;
    const cleanRes = await invokeCli(["gpu", "lease", "release", "lease-001", "--json"], baseUrl);
    expect(cleanRes.exitCode).toBe(0);
    expect(JSON.parse(cleanRes.stdout).promotedLeaseIds).toEqual(["lease-next1"]);

    // Force-override without --reason fails local validation with exit code 2
    const badOverride = await invokeCli(
      ["gpu", "lease", "release", "lease-001", "--force-override", "--json"],
      baseUrl,
    );
    expect(badOverride.exitCode).toBe(2);

    // Queue & audit views
    const queueRes = await invokeCli(["gpu", "lease", "queue", "--json"], baseUrl);
    expect(queueRes.exitCode).toBe(0);
    const auditRes = await invokeCli(["gpu", "lease", "audit", "--lease-id", "lease-001", "--json"], baseUrl);
    expect(auditRes.exitCode).toBe(0);
    expect(JSON.parse(auditRes.stdout).entries).toHaveLength(1);
  });

  it("exposes valid MCP tool schemas and executes authenticated JSON-RPC calls", async () => {
    const ctx: ResolvedAdminContext = {
      baseUrl,
      token: VALID_TOKEN,
      quotaPath: "/quota-admin",
      configPath: "/tmp/nonexistent.json",
      json: true,
      dryRun: false,
    };

    const initResp = await handleMcpJsonRpcRequest({ jsonrpc: "2.0", id: 1, method: "initialize" }, ctx);
    expect(initResp?.result).toMatchObject({ protocolVersion: MCP_PROTOCOL_VERSION });

    const listResp = await handleMcpJsonRpcRequest({ jsonrpc: "2.0", id: 2, method: "tools/list" }, ctx);
    const tools = (listResp?.result as { tools: McpToolDefinition[] }).tools;
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining([
      "gpu_status",
      "gpu_recommend",
      "gpu_doctor",
      "gpu_lease_list",
      "gpu_lease_request",
      "gpu_lease_release",
      "gpu_lease_cancel",
      "gpu_lease_audit",
      "storage_quota_status",
    ]));

    const statusCall = await handleMcpJsonRpcRequest({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "gpu_status", arguments: { cluster: "hpc01" } },
    }, ctx);
    expect((statusCall?.result as { isError: boolean }).isError).toBe(false);

    const recCall = await handleMcpJsonRpcRequest({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "gpu_recommend", arguments: { vram: "16G", gpus: 1, mode: "slurm" } },
    }, ctx);
    const recStruct = recCall?.result as {
      structuredContent: { best: { cudaVisibleDevices: string } };
    };
    expect(recStruct.structuredContent.best.cudaVisibleDevices).toBe("0");

    // dryRun lease request over MCP never mutates server
    const reqCountBefore = requests.length;
    const dryLeaseCall = await handleMcpJsonRpcRequest({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "gpu_lease_request",
        arguments: { nodeName: "gpu01", gpuIndices: "0", purpose: "MCP test", dryRun: true },
      },
    }, ctx);
    expect(requests.length).toBe(reqCountBefore);
    expect((dryLeaseCall?.result as { structuredContent: { dryRun: boolean } }).structuredContent.dryRun).toBe(true);

    // forceOverride without overrideReason returns structured MCP tool error
    const badRelease = await handleMcpJsonRpcRequest({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "gpu_lease_release", arguments: { leaseId: "lease-001", forceOverride: true } },
    }, ctx);
    expect((badRelease?.result as { isError: boolean }).isError).toBe(true);

    // storage_quota_status routes to MIS storage quota when cluster provided
    const quotaCall = await handleMcpJsonRpcRequest({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "storage_quota_status", arguments: { cluster: "hpc01" } },
    }, ctx);
    expect((quotaCall?.result as { isError: boolean }).isError).toBe(false);
  });
});

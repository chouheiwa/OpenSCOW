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

import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { runAdminCli } from "src/admin";
import { REDACTED } from "src/admin/redact";

interface RecordedRequest {
  method: string;
  url: string;
  pathname: string;
  query: Record<string, string>;
  headers: http.IncomingHttpHeaders;
  bodyText: string;
  bodyJson?: unknown;
}

interface CliRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

const VALID_TOKEN = "scow_secret_session_token_987654321";
const VALID_PASSWORD = "SuperSecret#Password123";

async function invokeCli(args: string[], envOverrides?: Record<string, string | undefined>): Promise<CliRunResult> {
  let stdout = "";
  let stderr = "";

  const origStdoutWrite = process.stdout.write.bind(process.stdout);
  const origStderrWrite = process.stderr.write.bind(process.stderr);
  const origExitCode = process.exitCode;
  const savedEnv: Record<string, string | undefined> = {};

  const managedKeys = [
    "SCOW_URL",
    "SCOW_USERNAME",
    "SCOW_PASSWORD",
    "SCOW_TOKEN",
    "SCOW_QUOTA_PATH",
    "SCOW_CONFIG_PATH",
    ...(envOverrides ? Object.keys(envOverrides) : []),
  ];
  for (const key of managedKeys) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  if (envOverrides) {
    for (const [k, v] of Object.entries(envOverrides)) {
      if (v !== undefined) {
        process.env[k] = v;
      }
    }
  }

  process.stdout.write = ((chunk: string | Uint8Array) => {
    stdout += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf-8");
    return true;
  }) as typeof process.stdout.write;

  process.stderr.write = ((chunk: string | Uint8Array) => {
    stderr += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf-8");
    return true;
  }) as typeof process.stderr.write;

  try {
    const exitCode = await runAdminCli(args, {
      scriptName: "scow-admin",
      version: "1.6.4",
      exitProcess: false,
    });
    return { exitCode, stdout, stderr };
  } finally {
    process.stdout.write = origStdoutWrite;
    process.stderr.write = origStderrWrite;
    process.exitCode = origExitCode;
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  }
}

describe("scow-admin business management CLI", () => {
  let server: http.Server;
  let baseUrl: string;
  let requests: RecordedRequest[] = [];
  let tempDir: string;
  let configPath: string;
  let failHealthMis = false;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const bodyText = Buffer.concat(chunks).toString("utf-8");
        const parsedUrl = new URL(req.url || "/", "http://127.0.0.1");
        const query: Record<string, string> = {};
        parsedUrl.searchParams.forEach((v, k) => {
          query[k] = v;
        });

        let bodyJson: unknown;
        if (bodyText && (req.headers["content-type"] || "").includes("application/json")) {
          try {
            bodyJson = JSON.parse(bodyText);
          } catch {
            // ignore
          }
        }

        requests.push({
          method: req.method || "GET",
          url: req.url || "/",
          pathname: parsedUrl.pathname,
          query,
          headers: req.headers,
          bodyText,
          bodyJson,
        });

        const cookieHeader = req.headers.cookie || "";
        const isAuthed = cookieHeader.includes(`SCOW_USER=${VALID_TOKEN}`);

        const sendJson = (status: number, data: unknown) => {
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(JSON.stringify(data));
        };

        // Health routes
        if (req.method === "GET" && parsedUrl.pathname === "/") {
          res.writeHead(200, { "Content-Type": "text/html" });
          res.end("<html>OpenSCOW</html>");
          return;
        }
        if (req.method === "GET" && parsedUrl.pathname === "/mis") {
          res.writeHead(failHealthMis ? 502 : 200, { "Content-Type": "text/html" });
          res.end(failHealthMis ? "Bad Gateway" : "<html>MIS</html>");
          return;
        }

        // Auth routes
        if (req.method === "POST" && parsedUrl.pathname === "/auth/public/auth") {
          const form = new URLSearchParams(bodyText);
          const u = form.get("username");
          const p = form.get("password");
          const cb = form.get("callbackUrl") || `${baseUrl}/mis/api/auth/callback`;
          if (u === "admin" && p === VALID_PASSWORD) {
            res.writeHead(302, {
              Location: `${cb}?token=${encodeURIComponent(VALID_TOKEN)}&fromAuth=true`,
            });
            res.end();
          } else {
            res.writeHead(200, { "Content-Type": "text/html" });
            res.end("<html>Invalid credentials</html>");
          }
          return;
        }

        if (req.method === "GET" && parsedUrl.pathname === "/mis/api/auth/callback") {
          if (query.token === VALID_TOKEN) {
            res.writeHead(302, {
              "Set-Cookie": `SCOW_USER=${VALID_TOKEN}; Path=/`,
              Location: "/mis",
            });
            res.end();
          } else {
            res.writeHead(403);
            res.end();
          }
          return;
        }

        if (req.method === "GET" && parsedUrl.pathname === "/mis/api/auth/validateToken") {
          if (query.token === VALID_TOKEN) {
            sendJson(200, {
              identityId: "admin",
              name: "Platform Admin",
              tenant: "default",
              platformRoles: [0, 1],
              tenantRoles: [0, 1],
              accountAffiliations: [],
            });
          } else {
            res.writeHead(403);
            res.end();
          }
          return;
        }

        if (req.method === "DELETE" && parsedUrl.pathname === "/mis/api/auth/logout") {
          res.writeHead(204);
          res.end();
          return;
        }

        // Protected MIS & quota-admin routes
        if (!isAuthed) {
          sendJson(401, { error: "Unauthorized" });
          return;
        }

        if (req.method === "GET" && parsedUrl.pathname === "/mis/api/admin/getAllUsers") {
          const allUsers = [
            {
              userId: "alice",
              name: "Alice Wang",
              availableAccounts: ["ai_lab"],
              tenantName: "default",
              createTime: "2026-01-10T00:00:00.000Z",
              platformRoles: [],
            },
            {
              userId: "bob",
              name: "Bob Li",
              availableAccounts: ["ai_lab"],
              tenantName: "default",
              createTime: "2026-02-12T00:00:00.000Z",
              platformRoles: [],
            },
          ];
          const filtered = query.idOrName
            ? allUsers.filter((u) => u.userId.includes(query.idOrName) || u.name.includes(query.idOrName))
            : allUsers;
          sendJson(200, { totalCount: filtered.length, platformUsers: filtered });
          return;
        }

        if (req.method === "POST" && parsedUrl.pathname === "/mis/api/users/create") {
          sendJson(200, { createdInAuth: true });
          return;
        }

        if (req.method === "PATCH" && parsedUrl.pathname === "/mis/api/admin/changePassword") {
          res.writeHead(204);
          res.end();
          return;
        }

        if (req.method === "GET" && parsedUrl.pathname === "/mis/api/admin/getAllAccounts") {
          sendJson(200, {
            results: [
              {
                tenantName: "lab_tenant",
                accountName: "ai_lab",
                userCount: 2,
                blocked: false,
                isInWhitelist: true,
                ownerId: "alice",
                ownerName: "Alice Wang",
                comment: "AI Research Group",
                balance: { positive: true, yuan: 500, decimalPlace: 2500 },
                defaultBlockThresholdAmount: { positive: true, yuan: 0, decimalPlace: 0 },
              },
            ],
          });
          return;
        }

        if (req.method === "POST" && parsedUrl.pathname === "/mis/api/tenant/createAccount") {
          sendJson(200, {});
          return;
        }

        if (req.method === "POST" && parsedUrl.pathname === "/mis/api/users/addToAccount") {
          res.writeHead(204);
          res.end();
          return;
        }

        if (req.method === "DELETE" && parsedUrl.pathname === "/mis/api/users/removeFromAccount") {
          res.writeHead(204);
          res.end();
          return;
        }

        if (req.method === "PUT" && parsedUrl.pathname === "/mis/api/tenant/blockAccount") {
          sendJson(200, { executed: true });
          return;
        }

        if (req.method === "PUT" && parsedUrl.pathname === "/mis/api/tenant/unblockAccount") {
          sendJson(200, { executed: true });
          return;
        }

        if (req.method === "PUT" && parsedUrl.pathname === "/mis/api/users/blockInAccount") {
          sendJson(200, { executed: true });
          return;
        }

        if (req.method === "PUT" && parsedUrl.pathname === "/mis/api/users/unblockInAccount") {
          sendJson(200, { executed: true });
          return;
        }

        if (req.method === "PUT" && parsedUrl.pathname === "/mis/api/tenant/accountWhitelist/whitelistAccount") {
          res.writeHead(204);
          res.end();
          return;
        }

        if (req.method === "DELETE" && parsedUrl.pathname === "/mis/api/tenant/accountWhitelist/dewhitelistAccount") {
          res.writeHead(204);
          res.end();
          return;
        }

        if (req.method === "GET" && parsedUrl.pathname === "/mis/api/tenant/accountWhitelist/getWhitelistedAccounts") {
          sendJson(200, {
            results: [
              {
                accountName: "ai_lab",
                ownerId: "alice",
                ownerName: "Alice Wang",
                operatorId: "admin",
                comment: "Key project",
                expirationTime: "2027-12-31T23:59:59.000Z",
              },
            ],
          });
          return;
        }

        // Quota-admin routes (default /quota-admin and custom /custom-quota)
        if (req.method === "GET" && (
          parsedUrl.pathname === "/quota-admin/api/quotas" ||
          parsedUrl.pathname === "/custom-quota/api/quotas"
        )) {
          sendJson(200, {
            updatedAt: "2026-12-07 09:00:00",
            disks: [
              { path: "/mnt/storage", totalGb: 3600.0, usedGb: 2700.0, freeGb: 900.0, usedPercent: 75.0 },
            ],
            users: [
              {
                username: "alice",
                name: "Alice Wang",
                uid: 2001,
                homeDir: "/mnt/storage/home/alice",
                homeExists: true,
                accounts: ["ai_lab"],
                usedGb: 12.5,
                softGb: 80.0,
                hardGb: 120.0,
                blockStatus: "ok",
                fileStatus: "ok",
                blockGrace: "",
                fileUsed: 1200,
                fileSoft: 300000,
                fileHard: 500000,
                initialized: true,
              },
            ],
          });
          return;
        }

        if (req.method === "POST" && parsedUrl.pathname === "/quota-admin/api/quotas/set") {
          const payload = bodyJson as Record<string, unknown>;
          sendJson(200, {
            ok: true,
            username: payload.username,
            softGb: payload.softGb,
            hardGb: payload.hardGb,
          });
          return;
        }

        if (req.method === "POST" && parsedUrl.pathname === "/quota-admin/api/quotas/sync-defaults") {
          sendJson(200, { ok: true, initialized: ["newuser1", "newuser2"]});
          return;
        }

        // Cluster & Job routes
        if (req.method === "GET" && parsedUrl.pathname === "/mis/api/simpleClustersInfo") {
          sendJson(200, {
            clustersInfo: {
              hpc01: { clusterId: "hpc01", displayName: "GPU Cluster 1", priority: 1 },
              hpc02: { clusterId: "hpc02", displayName: { default: "CPU Cluster 2" }, priority: 2 },
            },
          });
          return;
        }

        if (req.method === "GET" && parsedUrl.pathname === "/mis/api/admin/getClustersRuntimeInfo") {
          sendJson(200, {
            results: [
              { clusterId: "hpc01", activationStatus: 0, hpcEnabled: true },
              { clusterId: "hpc02", activationStatus: 1, hpcEnabled: true, deactivationComment: "Maintenance" },
            ],
          });
          return;
        }

        if (req.method === "GET" && parsedUrl.pathname === "/mis/api/job/runningJobs") {
          if (query.cluster === "hpc01") {
            sendJson(200, {
              results: [
                {
                  jobId: "10042",
                  partition: "gpu",
                  name: "train_llm",
                  user: "alice",
                  state: "RUNNING",
                  runningTime: "01:23:45",
                  nodes: "1",
                  nodesOrReason: "gpu-node-01",
                  account: "ai_lab",
                  cores: "8",
                  gpus: "2",
                  qos: "normal",
                  submissionTime: "2026-12-07T08:00:00Z",
                  timeLimit: "1-00:00:00",
                  workingDir: "/mnt/storage/home/alice/work",
                },
              ],
            });
          } else {
            sendJson(200, { results: []});
          }
          return;
        }

        if (req.method === "DELETE" && parsedUrl.pathname === "/mis/api/job/cancelJob") {
          res.writeHead(204);
          res.end();
          return;
        }

        if (req.method === "GET" && parsedUrl.pathname === "/mis/api/log/getOperationLog") {
          sendJson(200, {
            totalCount: 1,
            results: [
              {
                operationLogId: 99,
                operatorUserId: "admin",
                operatorUserName: "Platform Admin",
                operatorIp: "127.0.0.1",
                operationResult: 1,
                operationTime: "2026-12-07T09:30:00.000Z",
                operationEvent: { $case: "createUser", createUser: { userId: "alice" } },
              },
            ],
          });
          return;
        }

        sendJson(404, { error: `Unhandled mock route: ${req.method} ${parsedUrl.pathname}` });
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Failed to bind mock HTTP server");
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    requests = [];
    failHealthMis = false;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "scow-admin-test-"));
    configPath = path.join(tempDir, "scow-admin", "config.json");
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  describe("auth flow, config permissions, and secret protection", () => {
    it("logs in via redirect + SCOW_USER cookie, writes 0600 config, and never prints secrets", async () => {
      const res = await invokeCli([
        "auth", "login",
        "--url", baseUrl,
        "--username", "admin",
        "--password", VALID_PASSWORD,
        "--admin-config", configPath,
        "--json",
      ]);

      expect(res.exitCode).toBe(0);
      expect(res.stderr).toBe("");
      expect(res.stdout).not.toContain(VALID_PASSWORD);
      expect(res.stdout).not.toContain(VALID_TOKEN);

      const parsed = JSON.parse(res.stdout);
      expect(parsed).toEqual({
        ok: true,
        baseUrl,
        username: "admin",
        configPath,
      });

      // Verify exact OpenSCOW login requests
      expect(requests).toHaveLength(2);
      expect(requests[0].method).toBe("POST");
      expect(requests[0].pathname).toBe("/auth/public/auth");
      const form = new URLSearchParams(requests[0].bodyText);
      expect(form.get("username")).toBe("admin");
      expect(form.get("password")).toBe(VALID_PASSWORD);
      expect(form.get("code")).toBe("");
      expect(form.get("token")).toBe("");
      expect(form.get("callbackUrl")).toBe(`${baseUrl}/mis/api/auth/callback`);

      expect(requests[1].method).toBe("GET");
      expect(requests[1].pathname).toBe("/mis/api/auth/callback");
      expect(requests[1].query.token).toBe(VALID_TOKEN);

      // Verify saved config file & POSIX permissions (0600 file, 0700 dir)
      const saved = JSON.parse(fs.readFileSync(configPath, "utf-8"));
      expect(saved).toEqual({
        baseUrl,
        username: "admin",
        token: VALID_TOKEN,
      });
      if (process.platform !== "win32") {
        expect(fs.statSync(configPath).mode & 0o777).toBe(0o600);
        expect(fs.statSync(path.dirname(configPath)).mode & 0o777).toBe(0o700);
      }
    });

    it("supports auth status and auth logout using saved config", async () => {
      await invokeCli([
        "auth", "login",
        "--admin-config", configPath,
        "--json",
      ], {
        SCOW_URL: baseUrl,
        SCOW_USERNAME: "admin",
        SCOW_PASSWORD: VALID_PASSWORD,
      });

      requests = [];
      const statusRes = await invokeCli(["auth", "status", "--admin-config", configPath, "--json"]);
      expect(statusRes.exitCode).toBe(0);
      const statusJson = JSON.parse(statusRes.stdout);
      expect(statusJson.authenticated).toBe(true);
      expect(statusJson.user.identityId).toBe("admin");
      expect(statusRes.stdout).not.toContain(VALID_TOKEN);

      requests = [];
      const logoutRes = await invokeCli(["auth", "logout", "--admin-config", configPath, "--json"]);
      expect(logoutRes.exitCode).toBe(0);
      expect(JSON.parse(logoutRes.stdout)).toMatchObject({
        ok: true,
        remoteLogout: "ok",
        localCleared: true,
      });
      expect(requests[0].method).toBe("DELETE");
      expect(requests[0].pathname).toBe("/mis/api/auth/logout");

      // After logout, status reports unauthenticated with exitCode 1
      const afterLogout = await invokeCli(["auth", "status", "--admin-config", configPath, "--json"]);
      expect(afterLogout.exitCode).toBe(1);
      expect(JSON.parse(afterLogout.stdout).authenticated).toBe(false);
    });

    it("returns deterministic JSON error on invalid login without leaking password", async () => {
      const res = await invokeCli([
        "auth", "login",
        "--url", baseUrl,
        "--username", "admin",
        "--password", "wrong_pw_12345",
        "--admin-config", configPath,
        "--json",
      ]);
      expect(res.exitCode).toBe(1);
      expect(res.stdout).toBe("");
      expect(res.stderr).not.toContain("wrong_pw_12345");
      const errJson = JSON.parse(res.stderr);
      expect(errJson.ok).toBe(false);
      expect(errJson.error.code).toBe("AUTH_FAILED");
    });
  });

  describe("--dry-run zero-network guarantee and secret redaction", () => {
    const envWithAuth = () => ({
      SCOW_URL: baseUrl,
      SCOW_TOKEN: VALID_TOKEN,
      SCOW_CONFIG_PATH: configPath,
    });

    it("makes zero HTTP calls and redacts secrets across all mutating commands", async () => {
      const cases: string[][] = [
        ["auth", "login", "--username", "admin", "--password", VALID_PASSWORD, "--dry-run", "--json"],
        ["auth", "logout", "--dry-run", "--json"],
        [
          "user", "create", "charlie",
          "--name", "Charlie",
          "--email", "c@example.com",
          "--password", VALID_PASSWORD,
          "--account", "ai_lab",
          "--dry-run", "--json",
        ],
        ["user", "passwd", "alice", "--password", VALID_PASSWORD, "--dry-run", "--json"],
        ["account", "create", "nlp_lab", "--owner", "alice", "--comment", "NLP", "--dry-run", "--json"],
        ["account", "add-user", "ai_lab", "bob", "--dry-run", "--json"],
        ["account", "remove-user", "ai_lab", "bob", "--dry-run", "--json"],
        ["account", "block", "ai_lab", "--dry-run", "--json"],
        ["account", "block", "ai_lab", "bob", "--dry-run", "--json"],
        ["account", "unblock", "ai_lab", "--dry-run", "--json"],
        ["account", "unblock", "ai_lab", "bob", "--dry-run", "--json"],
        ["account", "whitelist", "ai_lab", "--comment", "VIP", "--dry-run", "--json"],
        ["account", "whitelist", "ai_lab", "--remove", "--dry-run", "--json"],
        ["quota", "set", "alice", "100", "150", "--dry-run", "--json"],
        ["quota", "sync-defaults", "--dry-run", "--json"],
        ["job", "cancel", "hpc01", "10042", "--user", "alice", "--dry-run", "--json"],
      ];

      for (const cmdArgs of cases) {
        requests = [];
        const res = await invokeCli(cmdArgs, envWithAuth());
        expect(res.exitCode).toBe(0);
        expect(res.stderr).toBe("");
        expect(requests).toHaveLength(0);
        expect(res.stdout).not.toContain(VALID_PASSWORD);
        expect(res.stdout).not.toContain(VALID_TOKEN);

        const parsed = JSON.parse(res.stdout);
        expect(parsed.dryRun).toBe(true);
      }

      // Specifically verify password fields are redacted to <REDACTED>
      const createRes = await invokeCli([
        "user", "create", "charlie",
        "--name", "Charlie",
        "--email", "c@example.com",
        "--password", VALID_PASSWORD,
        "--account", "ai_lab",
        "--dry-run", "--json",
      ], envWithAuth());
      const createPlan = JSON.parse(createRes.stdout);
      expect(createPlan.steps).toHaveLength(2);
      expect(createPlan.steps[0].body.password).toBe(REDACTED);
      expect(createPlan.steps[0].headers.Cookie).toBe(`SCOW_USER=${REDACTED}`);

      const passwdRes = await invokeCli([
        "user", "passwd", "alice", "--password", VALID_PASSWORD, "--dry-run", "--json",
      ], envWithAuth());
      expect(JSON.parse(passwdRes.stdout).body.newPassword).toBe(REDACTED);
    });
  });

  describe("user and account commands", () => {
    const authEnv = () => ({
      SCOW_URL: baseUrl,
      SCOW_TOKEN: VALID_TOKEN,
      SCOW_CONFIG_PATH: configPath,
    });

    it("lists, creates (with optional account), and updates user passwords", async () => {
      const listRes = await invokeCli(["user", "list", "--search", "alice", "--json"], authEnv());
      expect(listRes.exitCode).toBe(0);
      expect(JSON.parse(listRes.stdout).totalCount).toBe(1);
      expect(requests[0].query.idOrName).toBe("alice");

      requests = [];
      const createRes = await invokeCli([
        "user", "create", "dave",
        "--name", "Dave Chen",
        "--email", "dave@lab.edu",
        "--password", VALID_PASSWORD,
        "--account", "ai_lab",
        "--json",
      ], authEnv());
      expect(createRes.exitCode).toBe(0);
      expect(createRes.stdout).not.toContain(VALID_PASSWORD);
      expect(JSON.parse(createRes.stdout)).toEqual({
        ok: true,
        userId: "dave",
        name: "Dave Chen",
        email: "dave@lab.edu",
        createdInAuth: true,
        account: "ai_lab",
      });
      expect(requests).toHaveLength(2);
      expect(requests[0].pathname).toBe("/mis/api/users/create");
      expect(requests[0].bodyJson).toEqual({
        identityId: "dave",
        name: "Dave Chen",
        email: "dave@lab.edu",
        password: VALID_PASSWORD,
      });
      expect(requests[1].pathname).toBe("/mis/api/users/addToAccount");
      expect(requests[1].bodyJson).toEqual({
        identityId: "dave",
        accountName: "ai_lab",
        name: "Dave Chen",
      });

      requests = [];
      const pwRes = await invokeCli([
        "user", "passwd", "alice", "--password", VALID_PASSWORD, "--json",
      ], authEnv());
      expect(pwRes.exitCode).toBe(0);
      expect(requests[0].method).toBe("PATCH");
      expect(requests[0].pathname).toBe("/mis/api/admin/changePassword");
      expect(requests[0].bodyJson).toEqual({
        identityId: "alice",
        newPassword: VALID_PASSWORD,
      });
    });

    it("executes account list, create, add-user, remove-user, block/unblock, and whitelist", async () => {
      const listRes = await invokeCli(["account", "list", "--json"], authEnv());
      expect(listRes.exitCode).toBe(0);
      expect(JSON.parse(listRes.stdout).results[0].accountName).toBe("ai_lab");

      // account create auto-resolves ownerName from getAllUsers
      requests = [];
      const createRes = await invokeCli([
        "account", "create", "vision_lab", "--owner", "alice", "--comment", "Vision", "--json",
      ], authEnv());
      expect(createRes.exitCode).toBe(0);
      expect(requests[0].pathname).toBe("/mis/api/admin/getAllUsers");
      expect(requests[1].method).toBe("POST");
      expect(requests[1].pathname).toBe("/mis/api/tenant/createAccount");
      expect(requests[1].bodyJson).toEqual({
        accountName: "vision_lab",
        ownerId: "alice",
        ownerName: "Alice Wang",
        comment: "Vision",
      });

      // add-user auto-resolves name
      requests = [];
      const addRes = await invokeCli(["account", "add-user", "ai_lab", "bob", "--json"], authEnv());
      expect(addRes.exitCode).toBe(0);
      expect(requests[1].bodyJson).toEqual({
        accountName: "ai_lab",
        identityId: "bob",
        name: "Bob Li",
      });

      // remove-user uses DELETE + query params
      requests = [];
      const rmRes = await invokeCli(["account", "remove-user", "ai_lab", "bob", "--json"], authEnv());
      expect(rmRes.exitCode).toBe(0);
      expect(requests[0].method).toBe("DELETE");
      expect(requests[0].pathname).toBe("/mis/api/users/removeFromAccount");
      expect(requests[0].query).toEqual({ accountName: "ai_lab", identityId: "bob" });

      // block entire account (auto-resolves tenantName = lab_tenant)
      requests = [];
      const blkAcct = await invokeCli(["account", "block", "ai_lab", "--json"], authEnv());
      expect(blkAcct.exitCode).toBe(0);
      expect(requests[1].method).toBe("PUT");
      expect(requests[1].pathname).toBe("/mis/api/tenant/blockAccount");
      expect(requests[1].bodyJson).toEqual({ accountName: "ai_lab", tenantName: "lab_tenant" });

      // block single user in account
      requests = [];
      const blkUser = await invokeCli(["account", "block", "ai_lab", "bob", "--json"], authEnv());
      expect(blkUser.exitCode).toBe(0);
      expect(requests[0].method).toBe("PUT");
      expect(requests[0].pathname).toBe("/mis/api/users/blockInAccount");
      expect(requests[0].bodyJson).toEqual({ accountName: "ai_lab", identityId: "bob" });

      // unblock account & user
      requests = [];
      const unblkAcct = await invokeCli(
        ["account", "unblock", "ai_lab", "--tenant", "lab_tenant", "--json"],
        authEnv(),
      );
      expect(unblkAcct.exitCode).toBe(0);
      expect(requests[0].pathname).toBe("/mis/api/tenant/unblockAccount");
      expect(requests[0].bodyJson).toEqual({ accountName: "ai_lab", tenantName: "lab_tenant" });

      requests = [];
      const unblkUser = await invokeCli(["account", "unblock", "ai_lab", "bob", "--json"], authEnv());
      expect(unblkUser.exitCode).toBe(0);
      expect(requests[0].pathname).toBe("/mis/api/users/unblockInAccount");

      // whitelist add, list, remove
      requests = [];
      const wlAdd = await invokeCli([
        "account", "whitelist", "ai_lab",
        "--comment", "Grant",
        "--expires", "2028-01-01T00:00:00.000Z",
        "--json",
      ], authEnv());
      expect(wlAdd.exitCode).toBe(0);
      expect(requests[0].method).toBe("PUT");
      expect(requests[0].pathname).toBe("/mis/api/tenant/accountWhitelist/whitelistAccount");
      expect(requests[0].bodyJson).toEqual({
        accountName: "ai_lab",
        comment: "Grant",
        expirationTime: "2028-01-01T00:00:00.000Z",
      });

      requests = [];
      const wlList = await invokeCli(["account", "whitelist", "--list", "--json"], authEnv());
      expect(wlList.exitCode).toBe(0);
      expect(JSON.parse(wlList.stdout).results).toHaveLength(1);

      requests = [];
      const wlRm = await invokeCli(["account", "whitelist", "ai_lab", "--remove", "--json"], authEnv());
      expect(wlRm.exitCode).toBe(0);
      expect(requests[0].method).toBe("DELETE");
      expect(requests[0].pathname).toBe("/mis/api/tenant/accountWhitelist/dewhitelistAccount");
      expect(requests[0].query).toEqual({ accountName: "ai_lab" });
    });
  });

  describe("quota commands and client-side validation", () => {
    const authEnv = () => ({
      SCOW_URL: baseUrl,
      SCOW_TOKEN: VALID_TOKEN,
      SCOW_CONFIG_PATH: configPath,
    });

    it("lists quotas with default and custom quota-path, sets quota, and syncs defaults", async () => {
      const listRes = await invokeCli(["quota", "list", "--json"], authEnv());
      expect(listRes.exitCode).toBe(0);
      expect(requests[0].pathname).toBe("/quota-admin/api/quotas");
      expect(JSON.parse(listRes.stdout).users[0].username).toBe("alice");

      requests = [];
      const customRes = await invokeCli(["quota", "list", "--quota-path", "/custom-quota", "--json"], authEnv());
      expect(customRes.exitCode).toBe(0);
      expect(requests[0].pathname).toBe("/custom-quota/api/quotas");

      requests = [];
      const setRes = await invokeCli(["quota", "set", "alice", "80", "120", "--json"], authEnv());
      expect(setRes.exitCode).toBe(0);
      expect(requests[0].method).toBe("POST");
      expect(requests[0].pathname).toBe("/quota-admin/api/quotas/set");
      expect(requests[0].bodyJson).toEqual({
        username: "alice",
        softGb: 80,
        hardGb: 120,
        inodeSoft: 300000,
        inodeHard: 500000,
      });

      // Unlimited 0/0 is allowed
      requests = [];
      const unlimitedRes = await invokeCli(["quota", "set", "alice", "0", "0", "--json"], authEnv());
      expect(unlimitedRes.exitCode).toBe(0);
      expect(requests[0].bodyJson).toMatchObject({ username: "alice", softGb: 0, hardGb: 0 });

      requests = [];
      const syncRes = await invokeCli(["quota", "sync-defaults", "--json"], authEnv());
      expect(syncRes.exitCode).toBe(0);
      expect(requests[0].method).toBe("POST");
      expect(requests[0].pathname).toBe("/quota-admin/api/quotas/sync-defaults");
      expect(JSON.parse(syncRes.stdout).initialized).toEqual(["newuser1", "newuser2"]);
    });

    it("rejects invalid quota bounds client-side without sending any HTTP request", async () => {
      const invalidCases: string[][] = [
        ["quota", "set", "alice", "120", "80", "--json"], // hardGb < softGb
        ["quota", "set", "alice", "0", "100", "--json"], // mixed 0 and non-zero
        ["quota", "set", "alice", "100", "0", "--json"], // mixed non-zero and 0
        ["quota", "set", "INVALID_USER", "80", "120", "--json"], // invalid username pattern
        ["quota", "set", "alice", "80", "5000", "--json"], // exceeds 4096
        ["quota", "set", "alice", "80", "120", "--inode-soft", "600000", "--inode-hard", "500000", "--json"],
      ];

      for (const cmd of invalidCases) {
        requests = [];
        const res = await invokeCli(cmd, authEnv());
        expect(res.exitCode).toBe(2);
        expect(res.stdout).toBe("");
        expect(requests).toHaveLength(0);
        const err = JSON.parse(res.stderr);
        expect(err.ok).toBe(false);
        expect(err.error.code).toBe("VALIDATION_ERROR");
      }
    });
  });

  describe("job, cluster, audit, health, and human table output", () => {
    const authEnv = () => ({
      SCOW_URL: baseUrl,
      SCOW_TOKEN: VALID_TOKEN,
      SCOW_CONFIG_PATH: configPath,
    });

    it("lists jobs across all clusters or a specific cluster and cancels jobs", async () => {
      const allJobsRes = await invokeCli(["job", "list", "--json"], authEnv());
      expect(allJobsRes.exitCode).toBe(0);
      const allJobs = JSON.parse(allJobsRes.stdout);
      expect(allJobs.clusters).toEqual(["hpc01", "hpc02"]);
      expect(allJobs.totalCount).toBe(1);
      expect(allJobs.results[0]).toMatchObject({ cluster: "hpc01", jobId: "10042", user: "alice" });

      requests = [];
      const singleRes = await invokeCli(["job", "list", "--cluster", "hpc01", "--json"], authEnv());
      expect(singleRes.exitCode).toBe(0);
      expect(requests).toHaveLength(1);
      expect(requests[0].query.cluster).toBe("hpc01");

      requests = [];
      const cancelRes = await invokeCli([
        "job", "cancel", "hpc01", "10042", "--user", "alice", "--json",
      ], authEnv());
      expect(cancelRes.exitCode).toBe(0);
      expect(requests[0].method).toBe("DELETE");
      expect(requests[0].pathname).toBe("/mis/api/job/cancelJob");
      expect(requests[0].query).toEqual({ cluster: "hpc01", jobId: "10042" });
    });

    it("lists merged clusters with accurate activation status", async () => {
      const res = await invokeCli(["cluster", "list", "--json"], authEnv());
      expect(res.exitCode).toBe(0);
      const data = JSON.parse(res.stdout);
      expect(data.totalCount).toBe(2);
      expect(data.clusters[0]).toMatchObject({
        clusterId: "hpc01",
        displayName: "GPU Cluster 1",
        activationStatus: "ACTIVATED",
      });
      expect(data.clusters[1]).toMatchObject({
        clusterId: "hpc02",
        displayName: "CPU Cluster 2",
        activationStatus: "DEACTIVATED",
        deactivationComment: "Maintenance",
      });
    });

    it("lists operation audit logs with exact OpenSCOW query schema", async () => {
      const res = await invokeCli([
        "audit", "list", "--page", "2", "--page-size", "10", "--json",
      ], authEnv());
      expect(res.exitCode).toBe(0);
      expect(requests[0].pathname).toBe("/mis/api/log/getOperationLog");
      expect(requests[0].query).toMatchObject({
        type: "3",
        operatorUserIds: "",
        page: "2",
        pageSize: "10",
      });
      expect(JSON.parse(res.stdout).results[0].operationLogId).toBe(99);
    });

    it("reports structured health status for authenticated, unauthenticated, and degraded states", async () => {
      const authedHealth = await invokeCli(["health", "--json"], authEnv());
      expect(authedHealth.exitCode).toBe(0);
      const authedData = JSON.parse(authedHealth.stdout);
      expect(authedData.healthy).toBe(true);
      expect(authedData.checks.root.status).toBe("ok");
      expect(authedData.checks.mis.status).toBe("ok");
      expect(authedData.checks.quotaAdmin.status).toBe("ok");

      // Unauthenticated skips quota-admin
      const unauthHealth = await invokeCli(["health", "--json"], {
        SCOW_URL: baseUrl,
        SCOW_CONFIG_PATH: configPath,
      });
      expect(unauthHealth.exitCode).toBe(0);
      expect(JSON.parse(unauthHealth.stdout).checks.quotaAdmin.status).toBe("skipped");

      // Degraded MIS returns exitCode 1
      failHealthMis = true;
      const degraded = await invokeCli(["health", "--json"], authEnv());
      expect(degraded.exitCode).toBe(1);
      expect(JSON.parse(degraded.stdout).healthy).toBe(false);
    });

    it("renders human-readable tables when --json is omitted", async () => {
      const res = await invokeCli(["user", "list"], authEnv());
      expect(res.exitCode).toBe(0);
      expect(res.stdout).toContain("USER_ID");
      expect(res.stdout).toContain("alice");
      expect(res.stdout).toContain("Total: 2");
    });

    it("outputs clean JSON errors on unauthorized requests and invalid CLI arguments", async () => {
      const unauthRes = await invokeCli(["user", "list", "--json"], {
        SCOW_URL: baseUrl,
        SCOW_TOKEN: "expired_token_xyz",
        SCOW_CONFIG_PATH: configPath,
      });
      expect(unauthRes.exitCode).toBe(1);
      expect(unauthRes.stdout).toBe("");
      expect(unauthRes.stderr).not.toContain("expired_token_xyz");
      const unauthErr = JSON.parse(unauthRes.stderr);
      expect(unauthErr.ok).toBe(false);
      expect(unauthErr.error.status).toBe(401);

      const badArgs = await invokeCli(["user", "passwd", "alice", "--json"], authEnv());
      expect(badArgs.exitCode).toBe(2);
      expect(badArgs.stdout).toBe("");
      const argErr = JSON.parse(badArgs.stderr);
      expect(argErr.ok).toBe(false);
      expect(argErr.error.code).toBe("INVALID_ARGUMENTS");
    });
  });
});

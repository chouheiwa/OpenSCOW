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

import { readFileSync } from "fs";
import { join } from "path";
import {
  handleAccountAddUser,
  handleAccountBlock,
  handleAccountCreate,
  handleAccountList,
  handleAccountRemoveUser,
  handleAccountUnblock,
  handleAccountWhitelist,
} from "src/admin/commands/account";
import { handleAuditList } from "src/admin/commands/audit";
import {
  handleAuthLogin,
  handleAuthLogout,
  handleAuthStatus,
} from "src/admin/commands/auth";
import { handleClusterList } from "src/admin/commands/cluster";
import {
  handleGpuDoctor,
  handleGpuLeaseAudit,
  handleGpuLeaseCancel,
  handleGpuLeaseList,
  handleGpuLeaseRelease,
  handleGpuLeaseRequest,
  handleGpuRecommend,
  handleGpuStatus,
} from "src/admin/commands/gpu";
import { handleHealth } from "src/admin/commands/health";
import { handleJobCancel, handleJobList } from "src/admin/commands/job";
import {
  handleQuotaList,
  handleQuotaSet,
  handleQuotaSyncDefaults,
} from "src/admin/commands/quota";
import {
  handleUserCreate,
  handleUserList,
  handleUserPasswd,
} from "src/admin/commands/user";
import { resolveContext } from "src/admin/config";
import { outputError, ScowCliError } from "src/admin/output";
import { AdminGlobalOptions, ResolvedAdminContext } from "src/admin/types";
import { startMcpStdioServer } from "src/mcp/server";
import yargs, { Argv } from "yargs";

interface RawGlobalArgv {
  json?: boolean;
  dryRun?: boolean;
  url?: string;
  token?: string;
  quotaPath?: string;
  adminConfig?: string;
}

function extractGlobalOptions(argv: RawGlobalArgv): AdminGlobalOptions {
  return {
    json: Boolean(argv.json),
    dryRun: Boolean(argv.dryRun),
    url: argv.url,
    token: argv.token,
    quotaPath: argv.quotaPath,
    adminConfig: argv.adminConfig,
  };
}

async function runAction(
  argv: RawGlobalArgv,
  fn: (ctx: ResolvedAdminContext) => Promise<void>,
): Promise<void> {
  const opts = extractGlobalOptions(argv);
  try {
    const ctx = resolveContext(opts);
    await fn(ctx);
  } catch (err) {
    const exitCode = outputError(opts.json, err);
    process.exitCode = exitCode;
  }
}

export function registerAdminCommands<T>(y: Argv<T>): Argv<T> {
  return y
    .option("json", {
      type: "boolean",
      description: "Output pure valid JSON to stdout",
      default: false,
      global: true,
    })
    .option("dry-run", {
      type: "boolean",
      description: "Print planned mutating HTTP request(s) with redacted secrets without sending writes",
      default: false,
      global: true,
    })
    .option("url", {
      type: "string",
      description: "OpenSCOW base URL (overrides SCOW_URL and saved config)",
      global: true,
    })
    .option("token", {
      type: "string",
      description: "OpenSCOW SCOW_USER session token (overrides SCOW_TOKEN and saved config)",
      global: true,
    })
    .option("quota-path", {
      type: "string",
      description: "Quota-admin URL path or base URL (default: /quota-admin, env: SCOW_QUOTA_PATH)",
      global: true,
    })
    .option("admin-config", {
      type: "string",
      description: "Path to scow-admin config file (default: ~/.config/scow-admin/config.json, env: SCOW_CONFIG_PATH)",
      global: true,
    })
    .command("auth", "Authenticate with OpenSCOW", (authYargs) => {
      return authYargs
        .command(
          "login",
          "Log in to OpenSCOW and save session token locally (mode 0600)",
          (cmd) =>
            cmd
              .option("username", {
                alias: "u",
                type: "string",
                description: "Username (or set SCOW_USERNAME)",
              })
              .option("password", {
                alias: "p",
                type: "string",
                description: "Password (or set SCOW_PASSWORD)",
              })
              .option("otp-code", {
                type: "string",
                description: "Optional OTP code when MFA is enabled",
              }),
          async (argv) => {
            await runAction(argv, (ctx) =>
              handleAuthLogin(ctx, {
                url: argv.url,
                username: argv.username,
                password: argv.password,
                otpCode: argv.otpCode,
              }),
            );
          },
        )
        .command(
          "status",
          "Check current authentication status and token validity",
          (cmd) => cmd,
          async (argv) => {
            await runAction(argv, (ctx) => handleAuthStatus(ctx));
          },
        )
        .command(
          "logout",
          "Revoke remote session token and remove local stored credentials",
          (cmd) =>
            cmd.option("local-only", {
              type: "boolean",
              description: "Only clear local credentials without calling remote logout",
              default: false,
            }),
          async (argv) => {
            await runAction(argv, (ctx) =>
              handleAuthLogout(ctx, { localOnly: argv.localOnly }),
            );
          },
        )
        .demandCommand(1, "Specify an auth subcommand: login, status, logout");
    })
    .command("user", "Manage OpenSCOW users", (userYargs) => {
      return userYargs
        .command(
          "list",
          "List users (GET /mis/api/admin/getAllUsers)",
          (cmd) =>
            cmd
              .option("page", {
                type: "number",
                description: "Page number (>= 1)",
              })
              .option("page-size", {
                type: "number",
                description: "Number of users per page",
              })
              .option("search", {
                type: "string",
                description: "Filter by user ID or name (idOrName)",
              })
              .option("role", {
                type: "string",
                description: "Filter by platform role",
              })
              .option("sort-field", {
                type: "string",
                choices: ["userId", "name", "createTime"],
                description: "Sort field",
              })
              .option("sort-order", {
                type: "string",
                choices: ["ascend", "descend"],
                description: "Sort direction",
              }),
          async (argv) => {
            await runAction(argv, (ctx) =>
              handleUserList(ctx, {
                page: argv.page,
                pageSize: argv.pageSize,
                search: argv.search,
                role: argv.role,
                sortField: argv.sortField,
                sortOrder: argv.sortOrder,
              }),
            );
          },
        )
        .command(
          "create <userId>",
          "Create a new user (POST /mis/api/users/create)",
          (cmd) =>
            cmd
              .positional("userId", {
                type: "string",
                demandOption: true,
                description: "User login ID (identityId)",
              })
              .option("name", {
                type: "string",
                demandOption: true,
                description: "User full/display name",
              })
              .option("email", {
                type: "string",
                demandOption: true,
                description: "User email address",
              })
              .option("password", {
                type: "string",
                demandOption: true,
                description: "Initial password",
              })
              .option("account", {
                type: "string",
                description: "Optionally add the newly created user to this account",
              }),
          async (argv) => {
            await runAction(argv, (ctx) =>
              handleUserCreate(ctx, {
                userId: argv.userId,
                name: argv.name,
                email: argv.email,
                password: argv.password,
                account: argv.account,
              }),
            );
          },
        )
        .command(
          "passwd <userId>",
          "Reset a user's password as platform admin (PATCH /mis/api/admin/changePassword)",
          (cmd) =>
            cmd
              .positional("userId", {
                type: "string",
                demandOption: true,
                description: "User login ID (identityId)",
              })
              .option("password", {
                type: "string",
                demandOption: true,
                description: "New password",
              }),
          async (argv) => {
            await runAction(argv, (ctx) =>
              handleUserPasswd(ctx, {
                userId: argv.userId,
                password: argv.password,
              }),
            );
          },
        )
        .demandCommand(1, "Specify a user subcommand: list, create, passwd");
    })
    .command("account", "Manage OpenSCOW accounts (research groups)", (acctYargs) => {
      return acctYargs
        .command(
          "list",
          "List all accounts (GET /mis/api/admin/getAllAccounts)",
          (cmd) => cmd,
          async (argv) => {
            await runAction(argv, (ctx) => handleAccountList(ctx));
          },
        )
        .command(
          "create <accountName>",
          "Create a new account (POST /mis/api/tenant/createAccount)",
          (cmd) =>
            cmd
              .positional("accountName", {
                type: "string",
                demandOption: true,
                description: "Account name",
              })
              .option("owner", {
                type: "string",
                demandOption: true,
                description: "Owner user ID",
              })
              .option("owner-name", {
                type: "string",
                description: "Owner display name (auto-resolved from getAllUsers if omitted)",
              })
              .option("comment", {
                type: "string",
                description: "Optional account comment",
              }),
          async (argv) => {
            await runAction(argv, (ctx) =>
              handleAccountCreate(ctx, {
                accountName: argv.accountName,
                owner: argv.owner,
                ownerName: argv.ownerName,
                comment: argv.comment,
              }),
            );
          },
        )
        .command(
          "add-user <accountName> <userId>",
          "Add a user to an account (POST /mis/api/users/addToAccount)",
          (cmd) =>
            cmd
              .positional("accountName", {
                type: "string",
                demandOption: true,
                description: "Target account name",
              })
              .positional("userId", {
                type: "string",
                demandOption: true,
                description: "User ID to add",
              })
              .option("name", {
                type: "string",
                description: "User display name (auto-resolved from getAllUsers if omitted)",
              }),
          async (argv) => {
            await runAction(argv, (ctx) =>
              handleAccountAddUser(ctx, {
                accountName: argv.accountName,
                userId: argv.userId,
                name: argv.name,
              }),
            );
          },
        )
        .command(
          "remove-user <accountName> <userId>",
          "Remove a user from an account (DELETE /mis/api/users/removeFromAccount)",
          (cmd) =>
            cmd
              .positional("accountName", {
                type: "string",
                demandOption: true,
                description: "Target account name",
              })
              .positional("userId", {
                type: "string",
                demandOption: true,
                description: "User ID to remove",
              }),
          async (argv) => {
            await runAction(argv, (ctx) =>
              handleAccountRemoveUser(ctx, {
                accountName: argv.accountName,
                userId: argv.userId,
              }),
            );
          },
        )
        .command(
          "block <accountName> [userId]",
          "Block an account or a user within an account",
          (cmd) =>
            cmd
              .positional("accountName", {
                type: "string",
                demandOption: true,
                description: "Account name",
              })
              .positional("userId", {
                type: "string",
                description: "Optional user ID (if set, blocks only this user in the account)",
              })
              .option("tenant", {
                type: "string",
                description: "Tenant name when blocking an entire account (auto-resolved or 'default')",
              }),
          async (argv) => {
            await runAction(argv, (ctx) =>
              handleAccountBlock(ctx, {
                accountName: argv.accountName,
                userId: argv.userId,
                tenant: argv.tenant,
              }),
            );
          },
        )
        .command(
          "unblock <accountName> [userId]",
          "Unblock an account or a user within an account",
          (cmd) =>
            cmd
              .positional("accountName", {
                type: "string",
                demandOption: true,
                description: "Account name",
              })
              .positional("userId", {
                type: "string",
                description: "Optional user ID (if set, unblocks only this user in the account)",
              })
              .option("tenant", {
                type: "string",
                description: "Tenant name when unblocking an entire account (auto-resolved or 'default')",
              }),
          async (argv) => {
            await runAction(argv, (ctx) =>
              handleAccountUnblock(ctx, {
                accountName: argv.accountName,
                userId: argv.userId,
                tenant: argv.tenant,
              }),
            );
          },
        )
        .command(
          "whitelist [accountName]",
          "Add/remove an account from whitelist, or list whitelisted accounts",
          (cmd) =>
            cmd
              .positional("accountName", {
                type: "string",
                description: "Account name (required unless --list is set)",
              })
              .option("remove", {
                type: "boolean",
                default: false,
                description: "Remove account from whitelist (DELETE dewhitelistAccount)",
              })
              .option("list", {
                type: "boolean",
                default: false,
                description: "List whitelisted accounts",
              })
              .option("comment", {
                type: "string",
                description: "Whitelist comment",
              })
              .option("expires", {
                type: "string",
                description: "Expiration timestamp in ISO-8601 format (default: 1 year from now)",
              }),
          async (argv) => {
            await runAction(argv, (ctx) =>
              handleAccountWhitelist(ctx, {
                accountName: argv.accountName,
                remove: argv.remove,
                list: argv.list,
                comment: argv.comment,
                expires: argv.expires,
              }),
            );
          },
        )
        .demandCommand(
          1,
          "Specify an account subcommand: list, create, add-user, remove-user, block, unblock, whitelist",
        );
    })
    .command("quota", "Manage per-user disk quotas via quota-admin", (quotaYargs) => {
      return quotaYargs
        .command(
          "list",
          "List disk usage and per-user quotas (GET <quotaBase>/api/quotas)",
          (cmd) => cmd,
          async (argv) => {
            await runAction(argv, (ctx) => handleQuotaList(ctx));
          },
        )
        .command(
          "set <userId> <softGb> <hardGb>",
          "Set per-user disk quota (POST <quotaBase>/api/quotas/set)",
          (cmd) =>
            cmd
              .positional("userId", {
                type: "string",
                demandOption: true,
                description: "Target username (^[a-z][a-z0-9_-]{1,31}$)",
              })
              .positional("softGb", {
                type: "number",
                demandOption: true,
                description: "Soft limit in GB (0..4096; 0 with hardGb=0 means unlimited)",
              })
              .positional("hardGb", {
                type: "number",
                demandOption: true,
                description: "Hard limit in GB (0..4096; must be >= softGb when > 0)",
              })
              .option("inode-soft", {
                type: "number",
                default: 300000,
                description: "Soft inode limit (default: 300000)",
              })
              .option("inode-hard", {
                type: "number",
                default: 500000,
                description: "Hard inode limit (default: 500000)",
              }),
          async (argv) => {
            await runAction(argv, (ctx) =>
              handleQuotaSet(ctx, {
                userId: argv.userId,
                softGb: argv.softGb,
                hardGb: argv.hardGb,
                inodeSoft: argv.inodeSoft,
                inodeHard: argv.inodeHard,
              }),
            );
          },
        )
        .command(
          "sync-defaults",
          "Apply default quotas to uninitialized users (POST <quotaBase>/api/quotas/sync-defaults)",
          (cmd) => cmd,
          async (argv) => {
            await runAction(argv, (ctx) => handleQuotaSyncDefaults(ctx));
          },
        )
        .demandCommand(1, "Specify a quota subcommand: list, set, sync-defaults");
    })
    .command("job", "Inspect and cancel running Slurm jobs", (jobYargs) => {
      return jobYargs
        .command(
          "list",
          "List running jobs (GET /mis/api/job/runningJobs)",
          (cmd) =>
            cmd
              .option("cluster", {
                type: "string",
                description: "Cluster ID (queries all clusters if omitted)",
              })
              .option("user", {
                type: "string",
                description: "Filter by user ID",
              })
              .option("account", {
                type: "string",
                description: "Filter by account name",
              }),
          async (argv) => {
            await runAction(argv, (ctx) =>
              handleJobList(ctx, {
                cluster: argv.cluster,
                user: argv.user,
                account: argv.account,
              }),
            );
          },
        )
        .command(
          "cancel <cluster> <jobId>",
          "Cancel a running job (DELETE /mis/api/job/cancelJob)",
          (cmd) =>
            cmd
              .positional("cluster", {
                type: "string",
                demandOption: true,
                description: "Cluster ID",
              })
              .positional("jobId", {
                type: "string",
                demandOption: true,
                description: "Job ID",
              })
              .option("user", {
                type: "string",
                description: "Job owner user ID (metadata annotation for safety/audit clarity)",
              }),
          async (argv) => {
            await runAction(argv, (ctx) =>
              handleJobCancel(ctx, {
                cluster: argv.cluster,
                jobId: argv.jobId,
                user: argv.user,
              }),
            );
          },
        )
        .demandCommand(1, "Specify a job subcommand: list, cancel");
    })
    .command("cluster", "Inspect cluster configuration and runtime status", (clusterYargs) => {
      return clusterYargs
        .command(
          "list",
          "List clusters and runtime activation status",
          (cmd) => cmd,
          async (argv) => {
            await runAction(argv, (ctx) => handleClusterList(ctx));
          },
        )
        .demandCommand(1, "Specify a cluster subcommand: list");
    })
    .command("audit", "Query OpenSCOW operation audit logs", (auditYargs) => {
      return auditYargs
        .command(
          "list",
          "List operation audit logs (GET /mis/api/log/getOperationLog)",
          (cmd) =>
            cmd
              .option("page", {
                type: "number",
                default: 1,
                description: "Page number (>= 1)",
              })
              .option("page-size", {
                type: "number",
                default: 20,
                description: "Number of records per page",
              })
              .option("type", {
                type: "string",
                choices: ["platform", "tenant", "account", "user"],
                default: "platform",
                description: "Operation log query scope",
              })
              .option("operator", {
                type: "string",
                description: "Comma-separated operator user IDs",
              })
              .option("account", {
                type: "string",
                description: "Target account name (required when --type=account)",
              })
              .option("operation-type", {
                type: "string",
                description: "Filter by operation type name",
              })
              .option("start-time", {
                type: "string",
                description: "Start time filter (ISO-8601 date-time)",
              })
              .option("end-time", {
                type: "string",
                description: "End time filter (ISO-8601 date-time)",
              })
              .option("sort-by", {
                type: "string",
                choices: ["id", "operationResult", "operationTime", "operatorIp", "operatorUserId"],
                description: "Sort field",
              })
              .option("sort-order", {
                type: "string",
                choices: ["descend", "ascend"],
                description: "Sort order",
              }),
          async (argv) => {
            await runAction(argv, (ctx) =>
              handleAuditList(ctx, {
                page: argv.page,
                pageSize: argv.pageSize,
                type: argv.type,
                operator: argv.operator,
                account: argv.account,
                operationType: argv.operationType,
                startTime: argv.startTime,
                endTime: argv.endTime,
                sortBy: argv.sortBy,
                sortOrder: argv.sortOrder,
              }),
            );
          },
        )
        .demandCommand(1, "Specify an audit subcommand: list");
    })
    .command(
      "health",
      "Check health of OpenSCOW root, MIS web, and quota-admin endpoints",
      (cmd) => cmd,
      async (argv) => {
        await runAction(argv, (ctx) => handleHealth(ctx));
      },
    )
    .command("gpu", "Hybrid GPU governance, smart scheduling, doctor audit, and leases", (gpuYargs) => {
      return gpuYargs
        .command(
          "status",
          "Show shadow-aware real-time GPU telemetry across Slurm, Docker, host, and faults",
          (cmd) =>
            cmd
              .option("cluster", {
                type: "string",
                description: "Target cluster ID",
              })
              .option("node", {
                type: "string",
                description: "Filter by GPU node name",
              })
              .option("refresh", {
                type: "boolean",
                description: "Bypass short telemetry cache and force fresh probe",
                default: false,
              }),
          async (argv) => {
            await runAction(argv, (ctx) =>
              handleGpuStatus(ctx, {
                cluster: argv.cluster,
                node: argv.node,
                refresh: argv.refresh,
              }),
            );
          },
        )
        .command(
          "recommend",
          "Run 4-dimensional smart GPU recommendation with quota & shared-cache integration",
          (cmd) =>
            cmd
              .option("vram", {
                type: "string",
                demandOption: true,
                description: "Required VRAM per GPU (e.g. 24G, 16GB, 12288M)",
              })
              .option("gpus", {
                type: "number",
                demandOption: true,
                description: "Number of GPUs required",
              })
              .option("for", {
                type: "string",
                choices: ["slurm", "container"] as const,
                default: "slurm" as const,
                description: "Workload launch mode (slurm or container)",
              })
              .option("cluster", {
                type: "string",
                description: "Target cluster ID",
              })
              .option("arch", {
                type: "string",
                description: "Preferred GPU model substring (e.g. 4090, A100, H100)",
              })
              .option("min-ram", {
                type: "string",
                description: "Minimum host available RAM (e.g. 32G)",
              })
              .option("min-disk-gb", {
                type: "number",
                description: "Minimum free data disk headroom in GiB",
              })
              .option("prefer-node", {
                type: "string",
                description: "Preferred node name tiebreaker",
              }),
          async (argv) => {
            await runAction(argv, (ctx) =>
              handleGpuRecommend(ctx, {
                cluster: argv.cluster,
                vram: argv.vram,
                gpus: argv.gpus,
                for: argv.for,
                arch: argv.arch,
                minRam: argv.minRam,
                minDiskGb: argv.minDiskGb,
                preferNode: argv.preferNode,
              }),
            );
          },
        )
        .command(
          "doctor",
          "Audit Xid/rev-ff hardware faults, sustained idle-holding GPUs, and protected service health",
          (cmd) =>
            cmd
              .option("cluster", {
                type: "string",
                description: "Target cluster ID",
              })
              .option("node", {
                type: "string",
                description: "Filter audit to a single node",
              }),
          async (argv) => {
            await runAction(argv, (ctx) =>
              handleGpuDoctor(ctx, {
                cluster: argv.cluster,
                node: argv.node,
              }),
            );
          },
        )
        .command("lease", "Manage lightweight GPU leases, FIFO queue, and zero-residue release", (leaseYargs) => {
          return leaseYargs
            .command(
              "list",
              "List GPU leases",
              (cmd) =>
                cmd
                  .option("cluster", { type: "string", description: "Target cluster ID" })
                  .option("node", { type: "string", description: "Filter by node name" })
                  .option("status", {
                    type: "string",
                    choices: ["queued", "active", "releasing", "released", "expired", "cancelled"],
                    description: "Filter by lease status",
                  })
                  .option("user", { type: "string", description: "Filter by requester user ID" }),
              async (argv) => {
                await runAction(argv, (ctx) =>
                  handleGpuLeaseList(ctx, {
                    cluster: argv.cluster,
                    node: argv.node,
                    status: argv.status,
                    user: argv.user,
                  }),
                );
              },
            )
            .command(
              "queue",
              "Show active and queued GPU leases in queue order",
              (cmd) =>
                cmd
                  .option("cluster", { type: "string", description: "Target cluster ID" })
                  .option("node", { type: "string", description: "Filter by node name" }),
              async (argv) => {
                await runAction(argv, (ctx) =>
                  handleGpuLeaseList(ctx, {
                    cluster: argv.cluster,
                    node: argv.node,
                    queueOnly: true,
                  }),
                );
              },
            )
            .command(
              "request",
              "Request a lightweight GPU lease (POST /mis/api/gpu/leases/request)",
              (cmd) =>
                cmd
                  .option("node", { type: "string", demandOption: true, description: "Target GPU node name" })
                  .option("gpus", {
                    type: "string",
                    demandOption: true,
                    description: "Comma-separated GPU indices (e.g. 0,1)",
                  })
                  .option("purpose", {
                    type: "string",
                    default: "Interactive GPU session",
                    description: "Workload purpose",
                  })
                  .option("mode", {
                    type: "string",
                    choices: ["container", "slurm", "exclusive"] as const,
                    default: "container" as const,
                    description: "Workload mode",
                  })
                  .option("duration", { type: "number", description: "Lease duration in minutes (default 240)" })
                  .option("cluster", { type: "string", description: "Target cluster ID" })
                  .option("user", { type: "string", description: "Admin-only: request lease on behalf of user ID" })
                  .option("account", { type: "string", description: "Optional OpenSCOW account name" })
                  .option("yield", {
                    type: "boolean",
                    default: false,
                    description: "Willing to yield via YIELD_GPU.flag",
                  })
                  .option("yield-flag-path", { type: "string", description: "Custom YIELD_GPU.flag path" })
                  .option("priority", { type: "number", description: "Admin-only queue priority" }),
              async (argv) => {
                await runAction(argv, (ctx) =>
                  handleGpuLeaseRequest(ctx, {
                    cluster: argv.cluster,
                    node: argv.node,
                    gpus: argv.gpus,
                    user: argv.user,
                    account: argv.account,
                    purpose: argv.purpose,
                    mode: argv.mode,
                    duration: argv.duration,
                    yield: argv.yield,
                    yieldFlagPath: argv.yieldFlagPath,
                    priority: argv.priority,
                  }),
                );
              },
            )
            .command(
              "release <leaseId>",
              "Release a GPU lease after zero-residue PID verification",
              (cmd) =>
                cmd
                  .positional("leaseId", { type: "string", demandOption: true, description: "Lease ID" })
                  .option("force-override", {
                    type: "boolean",
                    default: false,
                    description: "Admin-only: override release gate when PIDs remain "
                      + "(requires --reason, never kills processes)",
                  })
                  .option("reason", {
                    type: "string",
                    description: "Audit reason (mandatory with --force-override)",
                  }),
              async (argv) => {
                await runAction(argv, (ctx) =>
                  handleGpuLeaseRelease(ctx, {
                    leaseId: argv.leaseId,
                    forceOverride: argv.forceOverride,
                    reason: argv.reason,
                  }),
                );
              },
            )
            .command(
              "cancel <leaseId>",
              "Cancel a queued GPU lease",
              (cmd) =>
                cmd
                  .positional("leaseId", { type: "string", demandOption: true, description: "Lease ID" })
                  .option("reason", { type: "string", description: "Optional cancellation reason" }),
              async (argv) => {
                await runAction(argv, (ctx) =>
                  handleGpuLeaseCancel(ctx, {
                    leaseId: argv.leaseId,
                    reason: argv.reason,
                  }),
                );
              },
            )
            .command(
              "audit",
              "Show immutable GPU lease audit trail",
              (cmd) =>
                cmd
                  .option("lease-id", { type: "string", description: "Filter by lease ID" })
                  .option("cluster", { type: "string", description: "Filter by cluster ID" })
                  .option("limit", { type: "number", description: "Max entries (1-200)" }),
              async (argv) => {
                await runAction(argv, (ctx) =>
                  handleGpuLeaseAudit(ctx, {
                    leaseId: argv.leaseId,
                    cluster: argv.cluster,
                    limit: argv.limit,
                  }),
                );
              },
            )
            .demandCommand(1, "Specify a lease subcommand: list, queue, request, release, cancel, audit");
        })
        .demandCommand(1, "Specify a gpu subcommand: status, recommend, doctor, lease");
    })
    .command("mcp", "Run the thin OpenSCOW GPU Governance MCP server adapter", (mcpYargs) => {
      return mcpYargs
        .command(
          "serve",
          "Start JSON-RPC 2.0 MCP server over stdio wrapping authenticated OpenSCOW APIs",
          (cmd) => cmd,
          async (argv) => {
            await runAction(argv, async (ctx) => {
              startMcpStdioServer(ctx);
            });
          },
        )
        .demandCommand(1, "Specify an mcp subcommand: serve");
    });
}

export function getCliVersion(): string {
  try {
    return JSON.parse(readFileSync(join(__dirname, "../../package.json"), "utf-8")).version;
  } catch {
    return "0.0.0";
  }
}

class HandledCliFailError extends Error {
  constructor(public readonly exitCode: number) {
    super("CLI argument parsing failed");
  }
}

export async function runAdminCli(
  args: string[],
  options?: {
    scriptName?: string;
    version?: string;
    exitProcess?: boolean;
  },
): Promise<number> {
  const wantsJson = args.includes("--json");
  const scriptName = options?.scriptName ?? "scow-admin";
  const version = options?.version ?? getCliVersion();
  const exitProcess = options?.exitProcess ?? true;

  process.exitCode = 0;

  let failedCode: number | undefined;

  const parser = registerAdminCommands(yargs(args))
    .scriptName(scriptName)
    .version(version)
    .strict()
    .demandCommand(1, "Specify a command: auth, user, account, quota, job, cluster, audit, health, gpu, mcp")
    .help()
    .exitProcess(exitProcess)
    .fail((msg, err) => {
      if (err instanceof HandledCliFailError) {
        throw err;
      }
      const errorObj = err ?? new ScowCliError({
        code: "INVALID_ARGUMENTS",
        message: msg || "Invalid command arguments.",
        exitCode: 2,
      });
      failedCode = outputError(wantsJson, errorObj);
      process.exitCode = failedCode;
      if (exitProcess) {
        process.exit(failedCode);
      }
      throw new HandledCliFailError(failedCode);
    });

  try {
    await parser.parseAsync();
  } catch (err) {
    if (err instanceof HandledCliFailError) {
      return err.exitCode;
    }
    throw err;
  }

  if (failedCode !== undefined) {
    return failedCode;
  }
  return typeof process.exitCode === "number" ? process.exitCode : 0;
}

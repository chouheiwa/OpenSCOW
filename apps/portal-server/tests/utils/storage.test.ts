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

import { SharedStorageConfigSchema } from "@scow/config/build/sharedStorage";
import { NodeSSH } from "node-ssh";
import {
  formatGracePeriod,
  parseDfBytesOutput,
  parseDirectoryListing,
  parseQuotaOutput,
  querySharedStorageOverSsh,
} from "src/utils/storage";
import { dummyLogger } from "ts-log";

describe("parseDfBytesOutput", () => {
  it("parses standard POSIX df -P -B1 output", () => {
    const out = [
      "Filesystem     1-blocks      Used Available Capacity Mounted on",
      "/dev/sdb1      4000787030016 1200000000000 2600000000000      32% /mnt/storage",
    ].join("\n");

    expect(parseDfBytesOutput(out)).toEqual({
      filesystem: "/dev/sdb1",
      totalBytes: 4000787030016,
      usedBytes: 1200000000000,
      availableBytes: 2600000000000,
      usagePercent: 32,
      mountedOn: "/mnt/storage",
    });
  });

  it("handles wrapped filesystem lines and mount paths with spaces", () => {
    const out = [
      "Filesystem 1-blocks Used Available Capacity Mounted on",
      "/dev/mapper/vg0-lv_data",
      "  100000000000 25000000000 75000000000 25% /mnt/lab storage",
    ].join("\n");

    expect(parseDfBytesOutput(out)).toEqual({
      filesystem: "/dev/mapper/vg0-lv_data",
      totalBytes: 100000000000,
      usedBytes: 25000000000,
      availableBytes: 75000000000,
      usagePercent: 25,
      mountedOn: "/mnt/lab storage",
    });
  });

  it("returns undefined for empty or malformed output", () => {
    expect(parseDfBytesOutput("")).toBeUndefined();
    expect(parseDfBytesOutput("Filesystem 1-blocks Used Available Capacity Mounted on\n")).toBeUndefined();
    expect(parseDfBytesOutput("Header\n/dev/sda1 notanumber 0 0 0% /")).toBeUndefined();
  });
});

describe("formatGracePeriod", () => {
  const now = 1_750_000_000;

  it("formats Unix epoch grace timestamps into readable remaining time", () => {
    expect(formatGracePeriod(String(now + 2 * 86400 + 5 * 3600), now)).toBe("2d 5h");
    expect(formatGracePeriod(String(now + 3 * 3600 + 20 * 60), now)).toBe("3h 20m");
    expect(formatGracePeriod(String(now + 45 * 60), now)).toBe("45m");
    expect(formatGracePeriod(String(now - 100), now)).toBe("expired");
  });

  it("handles zero, negative, and human-readable grace strings", () => {
    expect(formatGracePeriod("0", now)).toBe("");
    expect(formatGracePeriod("-", now)).toBe("");
    expect(formatGracePeriod("-10", now)).toBe("expired");
    expect(formatGracePeriod("6days", now)).toBe("6days");
  });
});

describe("parseQuotaOutput", () => {
  const now = 1_750_000_000;

  it("parses standard quota -u -p -w output", () => {
    const out = [
      "Disk quotas for user alice (uid 2001):",
      "     Filesystem  blocks   quota   limit   grace   files   quota   limit   grace",
      "      /dev/sdb1 52428800 104857600 125829120       0   12345  500000  600000       0",
    ].join("\n");

    expect(parseQuotaOutput(out, now)).toEqual([
      {
        filesystem: "/dev/sdb1",
        usedBytes: 52428800 * 1024,
        softLimitBytes: 104857600 * 1024,
        hardLimitBytes: 125829120 * 1024,
        gracePeriod: "",
        inodesUsed: 12345,
        inodesSoftLimit: 500000,
        inodesHardLimit: 600000,
        inodesGracePeriod: "",
        overSoftLimit: false,
      },
    ]);
  });

  it("parses wrapped lines with over-soft-limit asterisk and grace timestamp", () => {
    const graceTs = now + 5 * 86400 + 12 * 3600;
    const out = [
      "Disk quotas for user bob (uid 2002):",
      "     Filesystem  blocks   quota   limit   grace   files   quota   limit   grace",
      "     /dev/mapper/vg0-storage",
      `                115343360* 104857600 125829120 ${graceTs}   45000  500000  600000       0`,
    ].join("\n");

    expect(parseQuotaOutput(out, now)).toEqual([
      {
        filesystem: "/dev/mapper/vg0-storage",
        usedBytes: 115343360 * 1024,
        softLimitBytes: 104857600 * 1024,
        hardLimitBytes: 125829120 * 1024,
        gracePeriod: "5d 12h",
        inodesUsed: 45000,
        inodesSoftLimit: 500000,
        inodesHardLimit: 600000,
        inodesGracePeriod: "",
        overSoftLimit: true,
      },
    ]);
  });

  it("parses 7-column and 8-column non-raw quota output", () => {
    const out = [
      "Disk quotas for user carol (uid 2003):",
      "     Filesystem  blocks   quota   limit   grace   files   quota   limit   grace",
      "      /dev/sdb1 102400  204800  256000           1000  10000   12000",
      "      /dev/sdc1 220000* 204800  256000   6days   1500  10000   12000",
    ].join("\n");

    const parsed = parseQuotaOutput(out, now);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      filesystem: "/dev/sdb1",
      usedBytes: 102400 * 1024,
      overSoftLimit: false,
      gracePeriod: "",
      inodesUsed: 1000,
    });
    expect(parsed[1]).toMatchObject({
      filesystem: "/dev/sdc1",
      usedBytes: 220000 * 1024,
      overSoftLimit: true,
      gracePeriod: "6days",
      inodesUsed: 1500,
    });
  });

  it("returns empty array when user has no quota limits", () => {
    expect(parseQuotaOutput("Disk quotas for user alice (uid 2001): none\n", now)).toEqual([]);
    expect(parseQuotaOutput("", now)).toEqual([]);
  });
});

describe("parseDirectoryListing", () => {
  it("counts all entries and filters hidden entries from sampleItems", () => {
    const out = [".locks", "models--Qwen--Qwen2.5-7B", "models--meta-llama--Llama-3", "hub"].join("\n");
    expect(parseDirectoryListing(out, "", 0, 2)).toEqual({
      exists: true,
      itemCount: 4,
      sampleItems: ["models--Qwen--Qwen2.5-7B", "models--meta-llama--Llama-3"],
    });
  });

  it("distinguishes permission denied from missing directory", () => {
    expect(parseDirectoryListing("", "ls: cannot open directory '/x': Permission denied", 2)).toEqual({
      exists: true,
      itemCount: -1,
      sampleItems: [],
    });

    expect(parseDirectoryListing("", "ls: cannot access '/missing': No such file or directory", 2)).toEqual({
      exists: false,
      itemCount: -1,
      sampleItems: [],
    });
  });
});

describe("querySharedStorageOverSsh", () => {
  it("queries quota, df, caches, pools, and scratch using only fast commands", async () => {
    const executedCommands: string[] = [];

    const fakeSsh = {
      execCommand: jest.fn(async (cmd: string) => {
        executedCommands.push(cmd);

        if (cmd.startsWith("quota -u -p -w")) {
          return {
            code: 0,
            stdout: [
              "Disk quotas for user alice (uid 2001):",
              "     Filesystem  blocks   quota   limit   grace   files   quota   limit   grace",
              "      /dev/sdb1 52428800 104857600 125829120       0   1000  500000  600000       0",
            ].join("\n"),
            stderr: "",
          };
        }

        if (cmd.startsWith("df -P -B1 -- /mnt/storage")) {
          return {
            code: 0,
            stdout: [
              "Filesystem 1-blocks Used Available Capacity Mounted on",
              "/dev/sdb1 4000000000000 1000000000000 3000000000000 25% /mnt/storage",
            ].join("\n"),
            stderr: "",
          };
        }

        if (cmd.startsWith("df -P -B1 -- /data/scratch")) {
          return {
            code: 0,
            stdout: [
              "Filesystem 1-blocks Used Available Capacity Mounted on",
              "/dev/nvme0n1 1000000000000 200000000000 800000000000 20% /data/scratch",
            ].join("\n"),
            stderr: "",
          };
        }

        if (cmd.startsWith("ls -1A -- /mnt/storage/datasets/hf_cache")) {
          return {
            code: 0,
            stdout: "hub\nxet\n.locks\n",
            stderr: "",
          };
        }

        if (cmd.startsWith("ls -1A -- /mnt/storage/datasets/containers")) {
          return {
            code: 0,
            stdout: "pytorch-2.4-cu124.sif\nvllm-0.6.sif\n",
            stderr: "",
          };
        }

        if (cmd.startsWith("test -d /data/scratch")) {
          return { code: 0, stdout: "", stderr: "" };
        }

        return { code: 1, stdout: "", stderr: "unexpected command" };
      }),
    } as unknown as NodeSSH;

    const config: SharedStorageConfigSchema = {
      enabled: true,
      mountPoints: [
        { path: "/mnt/storage", name: "共享存储盘", description: "模型与数据共享盘" },
      ],
      sharedCaches: [
        {
          name: "HuggingFace 缓存",
          path: "/mnt/storage/datasets/hf_cache",
          envVar: "HF_HOME",
          quotaFree: true,
          linkMode: "hardlink",
        },
      ],
      publicPools: [
        {
          name: "Apptainer 容器池",
          path: "/mnt/storage/datasets/containers",
          category: "container",
          usageHint: "apptainer exec --nv /mnt/storage/datasets/containers/pytorch-2.4-cu124.sif python",
        },
      ],
      scratch: {
        path: "/data/scratch",
        retentionDays: 7,
        description: "7 天自动清理",
      },
    };

    const result = await querySharedStorageOverSsh(fakeSsh, "alice", config, dummyLogger);

    expect(result.enabled).toBe(true);
    expect(result.quotaAvailable).toBe(true);
    expect(result.userQuotas).toHaveLength(1);
    expect(result.mountPoints[0]).toMatchObject({
      name: "共享存储盘",
      path: "/mnt/storage",
      available: true,
      usagePercent: 25,
    });
    expect(result.sharedCaches[0]).toMatchObject({
      envVar: "HF_HOME",
      exists: true,
      itemCount: 3,
      quotaFree: true,
    });
    expect(result.publicPools[0]).toMatchObject({
      exists: true,
      itemCount: 2,
      sampleItems: ["pytorch-2.4-cu124.sif", "vllm-0.6.sif"],
    });
    expect(result.scratch).toMatchObject({
      path: "/data/scratch",
      retentionDays: 7,
      exists: true,
      available: true,
      usagePercent: 20,
    });

    // Ensure recursive `du` is NEVER executed
    expect(executedCommands.some((c) => /\bdu\b/.test(c))).toBe(false);
  });

  it("handles missing quota binary gracefully without failing", async () => {
    const fakeSsh = {
      execCommand: jest.fn(async (cmd: string) => {
        if (cmd.startsWith("quota")) {
          return { code: 127, stdout: "", stderr: "bash: quota: command not found" };
        }
        return { code: 1, stdout: "", stderr: "No such file or directory" };
      }),
    } as unknown as NodeSSH;

    const config: SharedStorageConfigSchema = {
      enabled: true,
      mountPoints: ["/nonexistent"],
      sharedCaches: [],
      publicPools: [],
    };

    const result = await querySharedStorageOverSsh(fakeSsh, "alice", config, dummyLogger);
    expect(result.enabled).toBe(true);
    expect(result.quotaAvailable).toBe(false);
    expect(result.userQuotas).toEqual([]);
    expect(result.mountPoints[0].available).toBe(false);
  });
});

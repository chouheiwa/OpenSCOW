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

import { Status } from "@grpc/grpc-js/build/src/constants";
import { MisConfigSchema } from "@scow/config/build/mis";
import { validateObject } from "@scow/lib-config";
import { ChangeStorageQuotaMode } from "@scow/protos/build/server/admin";

jest.mock("@scow/lib-ssh", () => ({
  ...jest.requireActual("@scow/lib-ssh"),
  getKeyPair: jest.fn(() => ({ privateKey: "mock-private-key", publicKey: "mock-public-key" })),
}));

import {
  buildDfCommand,
  buildGetentPasswdCommand,
  buildRepquotaCommand,
  buildSetQuotaCommand,
  buildSyncDefaultsCommand,
  CommandSpec,
  computeTargetLimitsForMode,
  deriveQuotaStatus,
  formatCommandSpec,
  KIB_PER_GB,
  listStorageQuotasWithRunner,
  mergeUserQuotas,
  parseDfOutput,
  parseGetentPasswd,
  parseRepquotaCsv,
  parseSingleGetentPasswd,
  queryUserStorageQuotaWithRunner,
  RemoteCommandRunner,
  ResolvedStorageQuotaConfig,
  resolveStorageQuotaConfig,
  setUserStorageQuotaWithRunner,
  StorageQuotaValidationError,
  syncDefaultStorageQuotasWithRunner,
  validateBlockLimits,
  validateInodeLimits,
  validateSafePath,
  validateUid,
  validateUsername,
} from "src/bl/storageQuota";

const baseConfig: ResolvedStorageQuotaConfig = {
  enabled: true,
  mountPoint: "/mnt/storage",
  clusterId: "hpc01",
  minUid: 2000,
  defaultSoftGb: 80,
  defaultHardGb: 120,
  defaultInodeSoft: 300000,
  defaultInodeHard: 500000,
  setQuotaCommand: "/usr/local/bin/lab-set-quota",
  syncDefaultsCommand: "/usr/local/bin/lab-quota-sync",
};

const samplePasswd = [
  "root:x:0:0:root:/root:/bin/bash",
  "daemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin",
  "ubuntu:x:1000:1000:Ubuntu:/home/ubuntu:/bin/bash",
  "alice:x:2001:2001:Alice Zhang,,,:/mnt/storage/home/alice:/bin/bash",
  "bob_2:x:2002:2002:Bob Li:/mnt/storage/home/bob_2:/bin/bash",
  "charlie-ml:x:2003:2003::/mnt/storage/home/charlie-ml:/bin/bash",
  "new-user:x:2004:2004:New Student:/mnt/storage/home/new-user:/bin/bash",
  "nobody:x:65534:65534:nobody:/nonexistent:/usr/sbin/nologin",
].join("\n");

const REPQUOTA_CSV_HEADER = [
  "User,BlockStatus,FileStatus,BlockSpaceUsed,BlockSoftLimit,BlockHardLimit,",
  "BlockGrace,FileSpaceUsed,FileSoftLimit,FileHardLimit,FileGrace",
].join("");

const sampleRepquotaCsv = [
  REPQUOTA_CSV_HEADER,
  "root,ok,ok,16,0,0,,2,0,0,",
  `alice,ok,ok,${10 * KIB_PER_GB},${80 * KIB_PER_GB},${120 * KIB_PER_GB},,12345,300000,500000,`,
  `bob_2,grace,ok,${95 * KIB_PER_GB},${80 * KIB_PER_GB},${120 * KIB_PER_GB},1735000000,50000,300000,500000,none`,
  `charlie-ml,over,ok,${120 * KIB_PER_GB},${80 * KIB_PER_GB},${120 * KIB_PER_GB},none,51000,300000,500000,0`,
  "#2099,ok,ok,4096,83886080,125829120,,10,300000,500000,",
].join("\n");

const sampleDf = [
  "Filesystem     1-blocks          Used      Available Capacity Mounted on",
  "/dev/sdb1      4000000000000 1200000000000 2600000000000      32% /mnt/storage",
  "/dev/nvme0n1p2  500000000000  125000000000  350000000000      27% /",
].join("\n");

describe("storageQuota config schema", () => {
  it("defaults storageQuota to disabled when omitted from mis.yaml", () => {
    const validated = validateObject(MisConfigSchema, {
      db: { host: "127.0.0.1", port: 3306, user: "root", dbName: "scow" },
    });
    expect(validated).not.toBeInstanceOf(Error);
    if (validated instanceof Error) { return; }

    const resolved = resolveStorageQuotaConfig(validated.storageQuota);
    expect(resolved).toEqual({
      enabled: false,
      mountPoint: "/mnt/storage",
      clusterId: undefined,
      minUid: 2000,
      defaultSoftGb: 80,
      defaultHardGb: 120,
      defaultInodeSoft: 300000,
      defaultInodeHard: 500000,
      setQuotaCommand: "/usr/local/bin/lab-set-quota",
      syncDefaultsCommand: "/usr/local/bin/lab-quota-sync",
    });
  });

  it("validates custom storageQuota configuration", () => {
    const validated = validateObject(MisConfigSchema, {
      db: { host: "127.0.0.1", port: 3306, user: "root", dbName: "scow" },
      storageQuota: {
        enabled: true,
        mountPoint: "/data",
        clusterId: "gpu-cluster",
        minUid: 3000,
        defaultSoftGb: 100,
        defaultHardGb: 150,
        defaultInodeSoft: 400000,
        defaultInodeHard: 600000,
      },
    });
    expect(validated).not.toBeInstanceOf(Error);
    if (validated instanceof Error) { return; }

    expect(validated.storageQuota?.enabled).toBe(true);
    expect(validated.storageQuota?.mountPoint).toBe("/data");
    expect(validated.storageQuota?.minUid).toBe(3000);
  });

  it("rejects out-of-range storageQuota schema values", () => {
    const badMinUid = validateObject(MisConfigSchema, {
      db: { host: "127.0.0.1", port: 3306, user: "root", dbName: "scow" },
      storageQuota: { enabled: true, minUid: 0 },
    });
    expect(badMinUid).toBeInstanceOf(Error);

    const badHardGb = validateObject(MisConfigSchema, {
      db: { host: "127.0.0.1", port: 3306, user: "root", dbName: "scow" },
      storageQuota: { enabled: true, defaultHardGb: 5000 },
    });
    expect(badHardGb).toBeInstanceOf(Error);
  });
});

describe("input and UID guardrails", () => {
  it("accepts valid POSIX usernames and rejects injection attempts", () => {
    expect(() => validateUsername("alice")).not.toThrow();
    expect(() => validateUsername("bob_2")).not.toThrow();
    expect(() => validateUsername("charlie-ml01")).not.toThrow();
    expect(() => validateUsername("a1")).not.toThrow();

    const invalidUsernames = [
      "",
      "a",
      "A",
      "Alice",
      "1alice",
      "-alice",
      "_alice",
      "alice; rm -rf /",
      "alice$(whoami)",
      "alice`id`",
      "alice && id",
      "alice|cat /etc/shadow",
      "alice\nbob",
      "../root",
      "a".repeat(33),
    ];

    for (const bad of invalidUsernames) {
      expect(() => validateUsername(bad)).toThrow(StorageQuotaValidationError);
    }
  });

  it("enforces minUid and upper UID boundary (< 60000)", () => {
    expect(() => validateUid(2000, 2000)).not.toThrow();
    expect(() => validateUid(59999, 2000)).not.toThrow();

    for (const badUid of [-1, 0, 1, 999, 1000, 1999, 60000, 65534, Number.NaN, 2000.5]) {
      expect(() => validateUid(badUid, 2000)).toThrow(StorageQuotaValidationError);
    }
  });

  it("validates block limits (0/0 unlimited or 0 < softGb <= hardGb <= 4096)", () => {
    expect(() => validateBlockLimits(0, 0)).not.toThrow();
    expect(() => validateBlockLimits(80, 120)).not.toThrow();
    expect(() => validateBlockLimits(200, 200)).not.toThrow();
    expect(() => validateBlockLimits(4096, 4096)).not.toThrow();

    expect(() => validateBlockLimits(120, 80)).toThrow(StorageQuotaValidationError);
    expect(() => validateBlockLimits(0, 120)).toThrow(StorageQuotaValidationError);
    expect(() => validateBlockLimits(80, 0)).toThrow(StorageQuotaValidationError);
    expect(() => validateBlockLimits(-1, 100)).toThrow(StorageQuotaValidationError);
    expect(() => validateBlockLimits(100, 4097)).toThrow(StorageQuotaValidationError);
    expect(() => validateBlockLimits(10.5, 20)).toThrow(StorageQuotaValidationError);
  });

  it("validates inode limits (0/0 unlimited or 0 < inodeSoft <= inodeHard)", () => {
    expect(() => validateInodeLimits(0, 0)).not.toThrow();
    expect(() => validateInodeLimits(300000, 500000)).not.toThrow();
    expect(() => validateInodeLimits(1000, 1000)).not.toThrow();

    expect(() => validateInodeLimits(500000, 300000)).toThrow(StorageQuotaValidationError);
    expect(() => validateInodeLimits(0, 500000)).toThrow(StorageQuotaValidationError);
    expect(() => validateInodeLimits(300000, 0)).toThrow(StorageQuotaValidationError);
    expect(() => validateInodeLimits(-1, 100)).toThrow(StorageQuotaValidationError);
  });

  it("validates safe absolute paths and rejects traversal or shell metacharacters", () => {
    expect(() => validateSafePath("/mnt/storage", "mountPoint")).not.toThrow();
    expect(() => validateSafePath("/", "mountPoint")).not.toThrow();
    expect(() => validateSafePath("/usr/local/bin/lab-set-quota", "setQuotaCommand")).not.toThrow();

    for (const badPath of [
      "",
      "mnt/storage",
      "/mnt/../etc",
      "/mnt/storage;id",
      "/mnt/storage $(id)",
      "/mnt/storage`id`",
      "/mnt/storage\n/bin/sh",
    ]) {
      expect(() => validateSafePath(badPath, "path")).toThrow(StorageQuotaValidationError);
    }
  });
});

describe("output parsers", () => {
  it("parses repquota -u -O csv output accurately", () => {
    const map = parseRepquotaCsv(sampleRepquotaCsv);

    expect(map.size).toBe(5);
    expect(map.get("alice")).toEqual({
      user: "alice",
      blockStatus: "ok",
      fileStatus: "ok",
      blockUsedKb: 10 * KIB_PER_GB,
      blockSoftKb: 80 * KIB_PER_GB,
      blockHardKb: 120 * KIB_PER_GB,
      blockGrace: "",
      fileUsed: 12345,
      fileSoft: 300000,
      fileHard: 500000,
      fileGrace: "",
    });
    expect(map.get("bob_2")?.blockStatus).toBe("grace");
    expect(map.get("bob_2")?.blockGrace).toBe("1735000000");
    expect(map.get("bob_2")?.fileGrace).toBe("");
    expect(map.get("charlie-ml")?.blockStatus).toBe("over");
    expect(map.get("charlie-ml")?.blockGrace).toBe("");
    expect(map.get("#2099")?.blockUsedKb).toBe(4096);
  });

  it("parses df -P -B1 output including wrapped lines and deduplication", () => {
    const disks = parseDfOutput(sampleDf);
    expect(disks).toEqual([
      {
        filesystem: "/dev/sdb1",
        mountPoint: "/mnt/storage",
        totalBytes: 4000000000000,
        usedBytes: 1200000000000,
        availableBytes: 2600000000000,
        usePercent: 32,
      },
      {
        filesystem: "/dev/nvme0n1p2",
        mountPoint: "/",
        totalBytes: 500000000000,
        usedBytes: 125000000000,
        availableBytes: 350000000000,
        usePercent: 27,
      },
    ]);

    const wrappedDf = [
      "Filesystem 1-blocks Used Available Capacity Mounted on",
      "/dev/mapper/ubuntu--vg-storage",
      "  2000000000000 500000000000 1500000000000 25% /mnt/storage",
      "/dev/mapper/ubuntu--vg-storage",
      "  2000000000000 500000000000 1500000000000 25% /mnt/storage",
    ].join("\n");
    const parsedWrapped = parseDfOutput(wrappedDf);
    expect(parsedWrapped).toHaveLength(1);
    expect(parsedWrapped[0].filesystem).toBe("/dev/mapper/ubuntu--vg-storage");
    expect(parsedWrapped[0].usePercent).toBe(25);
  });

  it("parses getent passwd filtering by minUid and merges with repquota and SCOW names", () => {
    const passwdEntries = parseGetentPasswd(samplePasswd, 2000);
    expect(passwdEntries.map((p) => p.username)).toEqual(["alice", "bob_2", "charlie-ml", "new-user"]);

    const singleRoot = parseSingleGetentPasswd("root:x:0:0:root:/root:/bin/bash");
    expect(singleRoot?.uid).toBe(0);

    const repMap = parseRepquotaCsv(sampleRepquotaCsv);
    const scowNames = new Map([["charlie-ml", "陈查理"]]);
    const merged = mergeUserQuotas(passwdEntries, repMap, scowNames);

    // Sorted by usedBytes descending: charlie-ml (120G), bob_2 (95G), alice (10G), new-user (0G)
    expect(merged.map((u) => u.username)).toEqual(["charlie-ml", "bob_2", "alice", "new-user"]);
    expect(merged[0]).toMatchObject({
      username: "charlie-ml",
      name: "陈查理",
      uid: 2003,
      usedGb: 120,
      softGb: 80,
      hardGb: 120,
      status: "over",
    });
    expect(merged[1]).toMatchObject({
      username: "bob_2",
      name: "Bob Li",
      status: "grace",
      blockGrace: "1735000000",
    });
    expect(merged[2]).toMatchObject({
      username: "alice",
      name: "Alice Zhang",
      status: "ok",
    });
    expect(merged[3]).toMatchObject({
      username: "new-user",
      name: "New Student",
      usedGb: 0,
      softGb: 0,
      hardGb: 0,
      status: "unlimited",
    });
  });

  it("derives quota health statuses correctly", () => {
    expect(deriveQuotaStatus({
      blockUsedKb: 0, blockSoftKb: 0, blockHardKb: 0, fileUsed: 0, fileSoft: 0, fileHard: 0,
    })).toBe("unlimited");
    expect(deriveQuotaStatus({
      blockUsedKb: 100, blockSoftKb: 200, blockHardKb: 300, fileUsed: 10, fileSoft: 100, fileHard: 200,
    })).toBe("ok");
    expect(deriveQuotaStatus({
      blockUsedKb: 250, blockSoftKb: 200, blockHardKb: 300, fileUsed: 10, fileSoft: 100, fileHard: 200,
    })).toBe("grace");
    expect(deriveQuotaStatus({
      blockUsedKb: 300, blockSoftKb: 200, blockHardKb: 300, fileUsed: 10, fileSoft: 100, fileHard: 200,
    })).toBe("over");
  });
});

describe("safe SSH command construction", () => {
  it("constructs repquota, df, getent, setquota, custom wrapper, and sync commands safely", () => {
    expect(formatCommandSpec(buildRepquotaCommand("/mnt/storage"))).toBe("repquota -u -O csv /mnt/storage");
    expect(formatCommandSpec(buildDfCommand("/mnt/storage"))).toBe("df -P -B1 /mnt/storage /");
    expect(formatCommandSpec(buildDfCommand("/"))).toBe("df -P -B1 /");
    expect(formatCommandSpec(buildGetentPasswdCommand())).toBe("getent passwd");
    expect(formatCommandSpec(buildGetentPasswdCommand("alice"))).toBe("getent passwd alice");

    const nativeSetCmd = buildSetQuotaCommand({
      username: "alice",
      softGb: 200,
      hardGb: 250,
      inodeSoft: 600000,
      inodeHard: 1000000,
      mountPoint: "/mnt/storage",
      setQuotaCommand: "/usr/local/bin/lab-set-quota",
      useCustomCommand: false,
    });
    expect(formatCommandSpec(nativeSetCmd)).toBe(
      `setquota -u alice ${200 * KIB_PER_GB} ${250 * KIB_PER_GB} 600000 1000000 /mnt/storage`,
    );

    const customSetCmd = buildSetQuotaCommand({
      username: "alice",
      softGb: 200,
      hardGb: 250,
      inodeSoft: 600000,
      inodeHard: 1000000,
      mountPoint: "/mnt/storage",
      setQuotaCommand: "/usr/local/bin/lab-set-quota",
      useCustomCommand: true,
    });
    expect(formatCommandSpec(customSetCmd)).toBe(
      "/usr/local/bin/lab-set-quota alice 200 250 600000 1000000",
    );

    const unlimitedCmd = buildSetQuotaCommand({
      username: "alice",
      softGb: 0,
      hardGb: 0,
      inodeSoft: 0,
      inodeHard: 0,
      mountPoint: "/mnt/storage",
      useCustomCommand: false,
    });
    expect(formatCommandSpec(unlimitedCmd)).toBe("setquota -u alice 0 0 0 0 /mnt/storage");

    expect(formatCommandSpec(buildSyncDefaultsCommand("/usr/local/bin/lab-quota-sync")))
      .toBe("/usr/local/bin/lab-quota-sync");
  });

  it("refuses to build commands with injection payloads", () => {
    expect(() => buildSetQuotaCommand({
      username: "alice;id",
      softGb: 80,
      hardGb: 120,
      inodeSoft: 300000,
      inodeHard: 500000,
      mountPoint: "/mnt/storage",
    })).toThrow(StorageQuotaValidationError);

    expect(() => buildRepquotaCommand("/mnt/storage; rm -rf /")).toThrow(StorageQuotaValidationError);
  });
});

describe("runner workflows", () => {
  it("lists disks and user quotas over mocked SSH runner", async () => {
    const run: RemoteCommandRunner = async (spec) => {
      if (spec.cmd === "repquota") {
        return { code: 0, stdout: sampleRepquotaCsv, stderr: "" };
      }
      if (spec.cmd === "df") {
        return { code: 0, stdout: sampleDf, stderr: "" };
      }
      if (spec.cmd === "getent") {
        return { code: 0, stdout: samplePasswd, stderr: "" };
      }
      throw new Error(`Unexpected command: ${spec.cmd}`);
    };

    const result = await listStorageQuotasWithRunner(run, "hpc01", baseConfig, new Map([["alice", "张爱丽"]]));
    expect(result.cluster).toBe("hpc01");
    expect(result.disks).toHaveLength(2);
    expect(result.users).toHaveLength(4);
    expect(result.users.find((u) => u.username === "alice")?.name).toBe("张爱丽");
  });

  it("blocks quota modification for UID < minUid before invoking setquota", async () => {
    const executed: CommandSpec[] = [];
    const run: RemoteCommandRunner = async (spec) => {
      executed.push(spec);
      if (spec.cmd === "getent" && spec.args[1] === "root") {
        return { code: 0, stdout: "root:x:0:0:root:/root:/bin/bash\n", stderr: "" };
      }
      if (spec.cmd === "getent" && spec.args[1] === "ubuntu") {
        return { code: 0, stdout: "ubuntu:x:1000:1000:Ubuntu:/home/ubuntu:/bin/bash\n", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    };

    await expect(setUserStorageQuotaWithRunner(run, {
      username: "root",
      softGb: 80,
      hardGb: 120,
      inodeSoft: 300000,
      inodeHard: 500000,
    }, baseConfig)).rejects.toMatchObject({ code: Status.PERMISSION_DENIED });

    await expect(setUserStorageQuotaWithRunner(run, {
      username: "ubuntu",
      softGb: 80,
      hardGb: 120,
      inodeSoft: 300000,
      inodeHard: 500000,
    }, baseConfig)).rejects.toMatchObject({ code: Status.PERMISSION_DENIED });

    // Only getent was executed; never setquota or lab-set-quota
    expect(executed.every((c) => c.cmd === "getent")).toBe(true);
  });

  it("falls back to setquota when custom setQuotaCommand is not executable", async () => {
    const executed: CommandSpec[] = [];
    const updatedRepquota = [
      REPQUOTA_CSV_HEADER,
      `alice,ok,ok,${10 * KIB_PER_GB},${200 * KIB_PER_GB},${250 * KIB_PER_GB},,12345,600000,1000000,`,
    ].join("\n");

    const run: RemoteCommandRunner = async (spec) => {
      executed.push(spec);
      if (spec.cmd === "getent") {
        return { code: 0, stdout: "alice:x:2001:2001:Alice:/mnt/storage/home/alice:/bin/bash\n", stderr: "" };
      }
      if (spec.cmd === "test") {
        return { code: 1, stdout: "", stderr: "" };
      }
      if (spec.cmd === "setquota") {
        return { code: 0, stdout: "", stderr: "" };
      }
      if (spec.cmd === "repquota") {
        return { code: 0, stdout: updatedRepquota, stderr: "" };
      }
      throw new Error(`Unexpected command: ${spec.cmd}`);
    };

    const user = await setUserStorageQuotaWithRunner(run, {
      username: "alice",
      softGb: 200,
      hardGb: 250,
      inodeSoft: 600000,
      inodeHard: 1000000,
    }, baseConfig);

    expect(user.softGb).toBe(200);
    expect(user.hardGb).toBe(250);
    expect(executed.some((c) => c.cmd === "setquota")).toBe(true);
    expect(executed.some((c) => c.cmd === "/usr/local/bin/lab-set-quota")).toBe(false);
  });

  it("uses custom setQuotaCommand when executable", async () => {
    const executed: CommandSpec[] = [];
    const run: RemoteCommandRunner = async (spec) => {
      executed.push(spec);
      if (spec.cmd === "getent") {
        return { code: 0, stdout: "alice:x:2001:2001:Alice:/mnt/storage/home/alice:/bin/bash\n", stderr: "" };
      }
      if (spec.cmd === "test") {
        return { code: 0, stdout: "", stderr: "" };
      }
      if (spec.cmd === "/usr/local/bin/lab-set-quota") {
        return { code: 0, stdout: "", stderr: "" };
      }
      if (spec.cmd === "repquota") {
        return { code: 0, stdout: sampleRepquotaCsv, stderr: "" };
      }
      throw new Error(`Unexpected command: ${spec.cmd}`);
    };

    await setUserStorageQuotaWithRunner(run, {
      username: "alice",
      softGb: 80,
      hardGb: 120,
      inodeSoft: 300000,
      inodeHard: 500000,
    }, baseConfig);

    const customCall = executed.find((c) => c.cmd === "/usr/local/bin/lab-set-quota");
    expect(customCall?.args).toEqual(["alice", "80", "120", "300000", "500000"]);
  });

  it("returns NOT_FOUND when querying or updating a missing Linux user", async () => {
    const run: RemoteCommandRunner = async () => ({ code: 2, stdout: "", stderr: "" });
    await expect(queryUserStorageQuotaWithRunner(run, "ghostuser", baseConfig))
      .rejects.toMatchObject({ code: Status.NOT_FOUND });
  });

  it("syncs defaults via native fallback only for eligible users without quotas", async () => {
    const setQuotaCalls: CommandSpec[] = [];
    const run: RemoteCommandRunner = async (spec) => {
      if (spec.cmd === "test") {
        return { code: 1, stdout: "", stderr: "" };
      }
      if (spec.cmd === "getent") {
        return { code: 0, stdout: samplePasswd, stderr: "" };
      }
      if (spec.cmd === "repquota") {
        return { code: 0, stdout: sampleRepquotaCsv, stderr: "" };
      }
      if (spec.cmd === "setquota") {
        setQuotaCalls.push(spec);
        return { code: 0, stdout: "", stderr: "" };
      }
      throw new Error(`Unexpected command: ${spec.cmd}`);
    };

    const result = await syncDefaultStorageQuotasWithRunner(run, baseConfig);
    expect(result.syncedCount).toBe(1);
    expect(result.syncedUsers).toEqual(["new-user"]);
    expect(setQuotaCalls).toHaveLength(1);
    expect(setQuotaCalls[0].args[1]).toBe("new-user");
  });

  it("computes target limits for ChangeStorageQuotaMode SET/INCREASE/DECREASE", () => {
    const current = {
      username: "alice",
      name: "Alice",
      uid: 2001,
      usedBytes: 0,
      usedGb: 0,
      softGb: 80,
      hardGb: 120,
      inodeUsed: 0,
      inodeSoft: 300000,
      inodeHard: 500000,
      blockStatus: "ok",
      fileStatus: "ok",
      blockGrace: "",
      fileGrace: "",
      status: "ok" as const,
    };

    expect(computeTargetLimitsForMode(current, ChangeStorageQuotaMode.SET, 240, baseConfig)).toEqual({
      softGb: 160,
      hardGb: 240,
      inodeSoft: 300000,
      inodeHard: 500000,
    });
    expect(computeTargetLimitsForMode(current, ChangeStorageQuotaMode.INCREASE, 60, baseConfig)).toEqual({
      softGb: 120,
      hardGb: 180,
      inodeSoft: 300000,
      inodeHard: 500000,
    });
    expect(computeTargetLimitsForMode(current, ChangeStorageQuotaMode.SET, 0, baseConfig)).toEqual({
      softGb: 0,
      hardGb: 0,
      inodeSoft: 0,
      inodeHard: 0,
    });
    expect(() => computeTargetLimitsForMode(current, ChangeStorageQuotaMode.DECREASE, 200, baseConfig))
      .toThrow(StorageQuotaValidationError);
  });
});

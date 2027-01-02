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

import { HttpError, JsonFetchResultPromiseLike } from "@ddadaal/next-typed-api-routes-runtime/lib/client";
import { ClusterActivationStatus } from "@scow/config/build/type";
import { numberToMoney } from "@scow/lib-decimal";
import { JobInfo } from "@scow/protos/build/common/ended_job";
import type { RunningJob } from "@scow/protos/build/common/job";
import { type Account } from "@scow/protos/build/server/account";
import type { AccountUserInfo, GetUserStatusResponse } from "@scow/protos/build/server/user";
import { type api } from "src/apis/api";
import { ClusterConnectionStatus } from "src/models/cluster";
import { OperationResult } from "src/models/operationLog";
import { AccountState, ClusterAccountInfo_ImportStatus, DisplayedAccountState, PlatformRole,
  TenantRole, UserInfo, UserRole, UserStatus } from "src/models/User";
import { DEFAULT_TENANT_NAME } from "src/utils/constants";

export type MockApi<TApi extends Record<
  string,
  (...args: any[]) => JsonFetchResultPromiseLike<any>>,
> = {[key in keyof TApi]: null | (
    (...args: Parameters<TApi[key]>) =>
    Promise<
      ReturnType<TApi[key]> extends PromiseLike<infer TSuc>
        ? TSuc
        : never
    >)
};



const mockJobInfo: JobInfo = {
  "biJobIndex": 3670368,
  "idJob": 5119061,
  "account": "hpc0006167252",
  "user": "1600011702",
  "partition": "C032M0128G",
  "nodelist": "a5u15n01",
  "jobName": "CoW",
  "cluster": "未名一号",
  "timeSubmit": "2020-04-23T22:23:00.000Z",
  "timeStart": "2020-04-23T22:25:12.000Z",
  "timeEnd": "2020-04-23T23:18:02.000Z",
  "gpu": 0,
  "cpusReq": 32,
  "memReq": 124000,
  "nodesReq": 1,
  "cpusAlloc": 32,
  "memAlloc": 124000,
  "nodesAlloc": 1,
  "timelimit": 7200,
  "timeUsed": 3170,
  "timeWait": 132,
  "qos": "normal",
  "recordTime": "2020-04-23T23:49:50.000Z",
  "accountPrice": numberToMoney(10),
  "tenantPrice": numberToMoney(20),
};

export const runningJob: RunningJob = {
  jobId: "123",
  account: "123",
  cores: "123",
  gpus: "123",
  name: "123",
  nodes: "123",
  nodesOrReason: "!23",
  partition: "123",
  qos: "123",
  runningTime: "123",
  state: "PENDING",
  submissionTime: "2021-12-22T16:16:02",
  user: "!23",
  timeLimit: "NOT_SET",
  workingDir: "/home/ddadaal/Code",
};

const mockAccounts: Required<Account>[] = [
  { accountName: "hpc123456", userCount: 3, blocked: true, tenantName: "default",
    ownerId: "123", ownerName: "哈哈", comment: "123",
    state: AccountState.NORMAL, isInWhitelist: false, displayedState: DisplayedAccountState.DISPLAYED_NORMAL,
    balance: numberToMoney(20), blockThresholdAmount: numberToMoney(0), defaultBlockThresholdAmount: numberToMoney(0) },
  { accountName: "hpc1234567", userCount: 10, blocked: false, tenantName: "default",
    ownerId: "123", ownerName: "哈哈哈哈", comment: "123",
    state: AccountState.NORMAL, isInWhitelist: false, displayedState: DisplayedAccountState.DISPLAYED_NORMAL,
    balance: numberToMoney(30), blockThresholdAmount: numberToMoney(0), defaultBlockThresholdAmount: numberToMoney(0) },
];

const mockUsers = [
  {
    tenantName: DEFAULT_TENANT_NAME,
    userId: "test",
    createTime: "2020-04-23T23:49:50.000Z",
    email: "test@test.com",
    name: "testuser",
    id: "123",
    tenantRoles: [TenantRole.TENANT_ADMIN, TenantRole.TENANT_FINANCE],
    platformRoles: [PlatformRole.PLATFORM_FINANCE, PlatformRole.PLATFORM_ADMIN],
    accountAffiliations: [
      { accountName: "hpc2001213077", role: UserRole.ADMIN },
      { accountName: "hpc2001213075", role: UserRole.USER },
    ],
  },
];


export const mockApi: MockApi<typeof api> = {

  getMissingDefaultPriceItems: async () => {
    return { items: ["test.test", "test1.test2"]};
  },


  getAllTenants: async () => (
    {
      totalCount: 3,
      platformTenants: [{
        tenantId: 1,
        tenantName: "test1",
        balance: numberToMoney(0.0000),
        userCount: 1,
        accountCount:1,
        createTime: "2022-10-05T23:49:50.000Z",
      },
      {
        tenantId: 2,
        tenantName: "test2",
        balance: numberToMoney(10.0000),
        userCount: 4,
        accountCount:2,
        createTime: "2022-10-05T23:49:50.000Z",
      },
      {
        tenantId: 3,
        tenantName: "test3",
        balance: numberToMoney(10.5),
        userCount: 5,
        accountCount:3,
        createTime: "2022-10-05T23:49:50.000Z",
      },
      ],
    }),

  getAllUsers: async () => ({
    totalCount: 3,
    platformUsers: [
      {
        userId: "123",
        name: "testuser",
        email: "testuser@test.com",
        availableAccounts: ["a_123"],
        tenantName: "tenant1",
        createTime: "2022-10-05T23:49:50.000Z",
        platformRoles: [PlatformRole.PLATFORM_FINANCE, PlatformRole.PLATFORM_ADMIN],
      },
      {
        userId: "test01",
        name: "test01",
        email: "test01@test.com",
        availableAccounts: ["a_test", "a_test01"],
        tenantName: "tenant2",
        createTime: "2022-10-05T23:49:50.000Z",
        platformRoles: [PlatformRole.PLATFORM_FINANCE, PlatformRole.PLATFORM_ADMIN],
      },
      {
        userId: "test02",
        name: "test02",
        email: "test02@test.com",
        availableAccounts: ["a_test", "a_test02"],
        tenantName: "tenant2",
        createTime: "2022-10-05T23:49:50.000Z",
        platformRoles: [PlatformRole.PLATFORM_FINANCE],
      },
      {
        userId: "test03",
        name: "test03",
        email: "test03@test.com",
        availableAccounts: ["a_test", "a_test03"],
        tenantName: "tenant2",
        createTime: "2022-10-05T23:49:50.000Z",
        platformRoles: [],
      },
    ],

  }),

  getPlatformUsersCounts: async () => ({
    totalCount: 4,
    totalAdminCount: 2,
    totalFinanceCount: 3,
  }),

  userExists: async () => ({
    existsInScow: false,
    existsInAuth: false,
  }),

  setPlatformRole: async () => ({ executed: true }),

  unsetPlatformRole: async () => ({ executed: false }),

  setTenantRole: async () => ({ executed: true }),

  unsetTenantRole: async () => ({ executed: false }),

  addBillingItem: async () => null,

  getTenants: async () => ({ names: ["DEFAULT", "another"]}),

  getBillingItems: async () => ({
    activeItems: [
      { cluster: "hpc01", partition: "compute", qos: "low",
        priceItem: { itemId: "HPC08", price: numberToMoney(0.01), amountStrategy: "max-cpusAlloc-mem" } },
      { cluster: "hpc01", partition: "compute", qos: "normal",
        priceItem: { itemId: "HPC02", price: numberToMoney(0.06), amountStrategy: "gpu" } },
      { cluster: "hpc01", partition: "compute", qos: "high",
        priceItem: { itemId: "HPC03", price: numberToMoney(0.08), amountStrategy: "gpu" } },
      { cluster: "hpc01", partition: "GPU", qos: "low",
        priceItem: { itemId: "HPC04", price: numberToMoney(10.00), amountStrategy: "gpu" } },
      { cluster: "hpc01", partition: "GPU", qos: "normal",
        priceItem: { itemId: "HPC05", price: numberToMoney(12.00), amountStrategy: "gpu" } },
      { cluster: "hpc01", partition: "GPU", qos: "high",
        priceItem: { itemId: "HPC06", price: numberToMoney(14.00), amountStrategy: "gpu" } },
    ],
    historyItems: [
      { cluster: "hpc01", partition: "compute", qos: "low",
        priceItem: { itemId: "HPC01", price: numberToMoney(0.04), amountStrategy: "max-cpusAlloc-mem" } },
      { cluster: "hpc01", partition: "compute", qos: "low",
        priceItem: { itemId: "HPC07", price: numberToMoney(0.02), amountStrategy: "gpu" } },
    ],
    nextId: "1",
  }),

  setAsInitAdmin: async () => null,
  unsetInitAdmin: async () => null,

  initGetAccounts: async () => ({ accounts: mockAccounts }),

  initGetUsers: async () => ({ users: mockUsers }),

  getAvailableBillingTable: null,

  createInitAdmin: async () => ({ createdInAuth: false }),

  importUsers: async () => null,

  getClusterUsers: async () => {
    return ({
      accounts: [
        {
          accountName: "a_user1",
          users: [
            { userId: "user1", userName: "user1", blocked: false },
            { userId: "user2", userName: "user2", blocked: false },
          ],
          owner: "user1",
          importStatus: ClusterAccountInfo_ImportStatus.NOT_EXISTING,
          blocked: false,
        },
        {
          accountName: "account2",
          users: [
            { userId: "user2", userName: "user2", blocked: false },
            { userId: "user3", userName: "user3", blocked: false },
          ],
          importStatus: ClusterAccountInfo_ImportStatus.HAS_NEW_USERS,
          blocked: false,
        },
        {
          accountName: "a_user4",
          users: [{ userId: "user4", userName: "user4", blocked: false }],
          importStatus: ClusterAccountInfo_ImportStatus.EXISTING,
          blocked: false,
        },
      ],
    });
  },

  completeInit: async () => null,

  getFetchJobInfo: async () => ({ fetchStarted: true, schedule: "*", lastFetchTime: new Date().toISOString() }),

  setFetchState: async () => null,
  fetchJobs: async () => ({ newJobsCount: 200 }),

  cancelJobChargeLimit: async () => null,
  setJobChargeLimit: async () => null,

  getRunningJobs: async () => ({ results: [runningJob]}),

  getTopSubmitJobUser: async () => ({ results: [{ userId: "test", count:10 }]}),

  getUsersWithMostJobSubmissions: async () => ({ results: [{ userName: "name1", userId: "test1", count:10 }]}),

  getNewJobCount: async () => ({ results: [{ date: { year: 2023, month: 12, day: 21 }, count: 10 }]}),

  getTenantUsers: async () => ({ results: mockUsers }),

  logout: async () => null,

  getCharges: async () => ({ results: [{
    tenantName: "tenant",
    amount: 10,
    comment: "123",
    index: 1,
    time: "123",
    accountName: "123",
    ipAddress: "127.0.0.1",
    operatorId: "123",
    type: "Task",
  }],
  }),

  getChargeRecordsTotalCount: async () => ({
    totalAmount: 10,
    totalCount: 10,
  }),

  getPayments: async () => ({ results: [{
    amount: 10,
    comment: "123",
    index: 1,
    time: "123",
    accountName: "123",
    ipAddress: "127.0.0.1",
    operatorId: "123",
    type: "Task",
  }], totalCount: 1, total: 10 }),

  getTenantPayments: async () => ({ results: [{
    amount: 10,
    comment: "123",
    index: 1,
    time: "123",
    tenantName: "default",
    ipAddress: "127.0.0.1",
    operatorId: "123",
    type: "Task",
  }], totalCount: 1, total: 10 }),

  getUsedPayTypes: async () => ({ types: ["Pay", "JobPriceChange"]}),

  changeJobPrice: async () => ({ count: 10 }),

  getJobByBiJobIndex: async () => ({ info: mockJobInfo }),

  getJobInfo: async () => ({ jobs: [mockJobInfo], totalCount: 1, totalPrice: numberToMoney(100) }),
  financePay: async () => ({ balance: 123 }),
  tenantFinancePay: async () => ({ balance: 123 }),
  authCallback: async () => undefined as never,
  getUserStatus: async () => MOCK_USER_STATUS,
  getAccountUsers: async () => ({
    totalCount: 2,
    results: [
      {
        name: "123",
        email: "123@123.com",
        status: UserStatus.BLOCKED,
        storageQuotas: {},
        userId: "123456",
        role: UserRole.ADMIN,
        jobChargeLimit: numberToMoney(20.4),
        usedJobChargeLimit: numberToMoney(10),
      },
      {
        name: "1234",
        email: "1234@123.com",
        status: UserStatus.UNBLOCKED,
        userId: "123456",
        role: UserRole.OWNER,
        storageQuotas: {
          "WM2": 100,
          "WM1": 200,
        },
      },
    ] as AccountUserInfo[],
  }),
  // addUserToAccount: async () => null,
  addUserToAccount: async ({ body }) => {
    if (body.name === "404") {
      throw new HttpError(404, { code: "USER_NOT_FOUND" });
    } else {
      return null;
    }
  },
  blockUserInAccount: async () => ({ executed: true }),
  unblockUserInAccount: async () => ({ executed: true }),
  blockAccount: async () => ({ executed: true }),
  unblockAccount: async () => ({ executed: true }),
  setBlockThreshold: async () => ({ executed: true }),
  setDefaultAccountBlockThreshold: async () => ({ executed: true }),
  getNewUserCount: async () => ({ results: [{ date: { year: 2023, month: 12, day: 21 }, count: 10 }]}),
  getActiveUserCount: async () => ({ results: [{ date: { year: 2023, month: 12, day: 21 }, count: 10 }]}),
  getTopChargeAccount: async () => ({ results: [{ accountName: "test",
    userName:"user1", chargedAmount: numberToMoney(10) }]}),
  getDailyCharge: async () => ({ results: [{ date: { year: 2023, month: 12, day: 21 }, amount: numberToMoney(10) }]}),
  getTopPayAccount: async () => ({ results: [{ accountName: "test", userName:"user1", payAmount: numberToMoney(10) }]}),
  getDailyPay: async () => ({ results: [{ date: { year: 2023, month: 12, day: 21 }, amount: numberToMoney(10) }]}),
  getPortalUsageCount: async () => ({ results: [{ operationType: "submitJob", count: 10 }]}),
  getMisUsageCount: async () => ({ results: [{ operationType: "createAccount", count: 10 }]}),
  getStatisticInfo: async () =>
    ({ totalUser: 10, totalAccount: 10, totalTenant: 10, newUser: 10, newAccount: 10, newTenant: 10 }),
  getJobTotalCount: async () => ({ count: 10 }),
  syncBlockStatus: async () => ({
    blockedFailedAccounts: [],
    unblockedFailedAccounts:[],
    blockedFailedUserAccounts: [],
  }),
  getSyncBlockStatusJobInfo: async () => ({
    syncStarted: false,
    schedule: "0 4 * * *",
  }),
  setSyncBlockStatusState:  async () => null,
  removeUserFromAccount: async () => null,
  setAdmin: async () => ({ executed: true }),
  unsetAdmin: async () => ({ executed: false }),
  queryStorageUsage: async () => ({ result: 10 }),
  changeStorageQuota: async () => ({ currentQuota: 10 }),
  queryStorageQuota: async () => ({ currentQuota: 10 }),
  listStorageQuotas: async () => ({
    cluster: "hpc01",
    mountPoint: "/mnt/storage",
    minUid: 2000,
    defaultSoftGb: 80,
    defaultHardGb: 120,
    defaultInodeSoft: 300000,
    defaultInodeHard: 500000,
    disks: [
      {
        filesystem: "/dev/sdb1",
        mountPoint: "/mnt/storage",
        totalBytes: 4 * 1024 ** 4,
        usedBytes: 1.2 * 1024 ** 4,
        availableBytes: 2.8 * 1024 ** 4,
        usePercent: 30,
      },
      {
        filesystem: "/dev/nvme0n1p2",
        mountPoint: "/",
        totalBytes: 500 * 1024 ** 3,
        usedBytes: 120 * 1024 ** 3,
        availableBytes: 380 * 1024 ** 3,
        usePercent: 24,
      },
    ],
    users: [
      {
        username: "alice",
        name: "Alice",
        uid: 2001,
        usedBytes: 42 * 1024 ** 3,
        usedGb: 42,
        softGb: 80,
        hardGb: 120,
        inodeUsed: 12450,
        inodeSoft: 300000,
        inodeHard: 500000,
        blockStatus: "ok",
        fileStatus: "ok",
        blockGrace: "",
        fileGrace: "",
        status: "ok",
      },
    ],
  }),
  setStorageQuota: async ({ body }) => ({
    user: {
      username: body.username,
      name: body.username,
      uid: 2001,
      usedBytes: 42 * 1024 ** 3,
      usedGb: 42,
      softGb: body.softGb,
      hardGb: body.hardGb,
      inodeUsed: 12450,
      inodeSoft: body.inodeSoft,
      inodeHard: body.inodeHard,
      blockStatus: "ok",
      fileStatus: "ok",
      blockGrace: "",
      fileGrace: "",
      status: body.softGb === 0 && body.hardGb === 0 ? "unlimited" : "ok",
    },
  }),
  syncDefaultStorageQuotas: async () => ({
    syncedCount: 1,
    syncedUsers: ["newuser"],
    output: "Applied default quota (80G/120G) to newuser",
  }),
  getAccounts: async () => ({ totalCount: mockAccounts.length, results: mockAccounts }),
  getAllAccounts: async () => ({ totalCount: mockAccounts.length, results: mockAccounts }),
  changeJobTimeLimit: async () => null,
  queryJobTimeLimit: async () => ({ result: 10 }),
  cancelJob: async () => null,
  createAccount: async () => { return {}; },
  dewhitelistAccount: async () => null,
  whitelistAccount: async () => null,
  getWhitelistedAccounts: async () => ({ results: [{
    accountName: "123",
    addTime: "2020-04-23T23:49:50.000Z",
    comment: "comment",
    operatorId: "123",
    ownerId: "123",
    ownerName: "123",
    balance: numberToMoney(10.5),
  }], totalCount: 1 }),

  changePassword: async () => null,
  changeEmail: async () => null,
  changePasswordAsPlatformAdmin: async () => null,
  changePasswordAsTenantAdmin: async () => null,
  checkPassword: null,
  createUser: async () => (
    { id: 1,
      createdInAuth: false,
    }),
  createTenant: async () => ({ createdInAuth: true }),
  createTenantWithExistingUserAsAdmin: async () => null,
  validateToken: async () => MOCK_USER_INFO,

  getOperationLogs: async () => ({ results: [{
    operationLogId: 99,
    operatorUserId: "testUser",
    operatorUserName: "testUser",
    operatorIp: "localhost",
    operationResult: OperationResult.SUCCESS,
    operationTime: "2020-04-23T23:49:50.000Z",
    operationEvent: { $case: "login", login: {} },
  }], totalCount: 1 }),

  getCustomEventTypes: async () => ({ results: []}),

  getAlarmDbId: async () => ({
    id: 13,
    uid: "kfcfkxq4",
    name: "alertdb",
    type: "mysql",
  }),
  getAlarmLogs: async () => ({ results: [{
    id: 13,
    status: "resolved",
    severity: "Warning",
    fingerprint: "38cc18aad8e553f6",
    description: "hpc01 partition: normal - CPU usage above 80% (current value: 1)",
    startsAt: 1702886670000,
    endsAt: 1702889670000,
  }]}),
  getAlarmLogsCount: async () => ({ totalCount: 1 }),
  changeTenant: async () => null,

  getClusterConfigFiles: async () => ({ clusterConfigs: {
    hpc01: {
      displayName: "hpc01Name",
      priority: 1,
      adapterUrl: "0.0.0.0:0000",
      proxyGateway: undefined,
      loginNodes: [{ "address": "localhost:22222", "name": "login" }],
      loginDesktop: undefined,
      turboVncPath: undefined,
      crossClusterFileTransfer: undefined,
      hpc: { enabled: true },
      ai: { enabled: false },
      k8s: undefined,
    },
  } }),

  getSimpleClustersInfoFromConfigFiles: async () => ({
    clustersInfo: {
      hpc01: {
        displayName: "hpc01Name",
        priority: 1,
        clusterId: "hpc01",
      },
    },
  }),

  getClustersConnectionInfo: async () => ({ results: [{
    clusterId: "hpc01",
    schedulerName: "hpc",
    connectionStatus: ClusterConnectionStatus.AVAILABLE,
    partitions: [],
  }]}),

  getClustersRuntimeInfo: async () => ({ results: [{
    clusterId: "hpc01",
    activationStatus: ClusterActivationStatus.ACTIVATED,
    operatorId: undefined,
    operatorName: undefined,
    comment: "",
  }]}),

  activateCluster: async () => ({ executed: true }),
  deactivateCluster: async () => ({ executed: true }),

  exportAccount: null,
  exportChargeRecord: null,
  exportPayRecord: null,
  exportUser: null,
  exportOperationLog: null,

  getGpuStatus: async () => ({
    enabled: true,
    cluster: "hpc01",
    collectedAt: new Date().toISOString(),
    summary: {
      totalNodes: 1,
      reachableNodes: 1,
      totalGpus: 4,
      idleGpus: 1,
      slurmGpus: 1,
      dockerGpus: 1,
      hostGpus: 1,
      faultedGpus: 0,
      idleWarningGpus: 1,
      activeLeases: 1,
      queuedLeases: 1,
    },
    nodes: [
      {
        nodeName: "gpu-node-01",
        host: "10.0.0.10",
        partition: "gpu",
        costWeight: 1,
        reachable: true,
        errorMessage: "",
        collectedAt: new Date().toISOString(),
        hostRamTotalMb: 262144,
        hostRamAvailableMb: 184320,
        hostRamBelowMargin: false,
        disks: [
          {
            mountPoint: "/",
            filesystem: "/dev/nvme0n1p2",
            totalBytes: 500 * 1024 ** 3,
            usedBytes: 180 * 1024 ** 3,
            availableBytes: 320 * 1024 ** 3,
            usePercent: 36,
            isRoot: true,
            isDataMount: false,
            belowSafetyMargin: false,
            safetyMarginGb: 20,
          },
          {
            mountPoint: "/mnt/storage",
            filesystem: "/dev/sdb1",
            totalBytes: 16 * 1024 ** 4,
            usedBytes: 6.4 * 1024 ** 4,
            availableBytes: 9.6 * 1024 ** 4,
            usePercent: 40,
            isRoot: false,
            isDataMount: true,
            belowSafetyMargin: false,
            safetyMarginGb: 50,
          },
        ],
        gpus: [
          {
            index: 0,
            uuid: "GPU-mock-0",
            name: "NVIDIA GeForce RTX 4090",
            pciBusId: "0000:17:00.0",
            memoryUsedMb: 18,
            memoryTotalMb: 24564,
            memoryFreeMb: 24546,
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
            uuid: "GPU-mock-1",
            name: "NVIDIA GeForce RTX 4090",
            pciBusId: "0000:3b:00.0",
            memoryUsedMb: 18432,
            memoryTotalMb: 24564,
            memoryFreeMb: 6132,
            utilizationGpuPercent: 94,
            utilizationMemoryPercent: 76,
            temperatureC: 72,
            powerDrawW: 390,
            powerLimitW: 450,
            ownershipClass: "slurm_job",
            ownerUser: "alice",
            ownerDisplayName: "Alice Zhang",
            slurmJobId: "48291",
            slurmPartition: "gpu",
            containerName: "",
            containerImage: "",
            isProtected: false,
            idleWarning: false,
            idleHoldingMinutes: 0,
            faultReason: "",
            activeLeaseId: "",
            activeLeaseUser: "",
            processes: [
              {
                pid: 41201,
                uid: 2001,
                username: "alice",
                displayName: "Alice Zhang",
                command: "python train_llm.py",
                usedMemoryMb: 18432,
                ownershipClass: "slurm_job",
                slurmJobId: "48291",
                slurmPartition: "gpu",
                containerId: "",
                containerName: "",
                containerImage: "",
                inferredOwner: "alice",
                isProtected: false,
                protectedPattern: "",
              },
            ],
          },
          {
            index: 2,
            uuid: "GPU-mock-2",
            name: "NVIDIA GeForce RTX 4090",
            pciBusId: "0000:65:00.0",
            memoryUsedMb: 20100,
            memoryTotalMb: 24564,
            memoryFreeMb: 4464,
            utilizationGpuPercent: 86,
            utilizationMemoryPercent: 81,
            temperatureC: 69,
            powerDrawW: 340,
            powerLimitW: 450,
            ownershipClass: "docker_container",
            ownerUser: "bob",
            ownerDisplayName: "Bob Li",
            slurmJobId: "",
            slurmPartition: "",
            containerName: "/Others-Training",
            containerImage: "pytorch/pytorch:2.4-cuda12.4",
            isProtected: true,
            idleWarning: false,
            idleHoldingMinutes: 0,
            faultReason: "",
            activeLeaseId: "lease-mock01",
            activeLeaseUser: "bob",
            processes: [
              {
                pid: 55110,
                uid: 0,
                username: "bob",
                displayName: "Bob Li",
                command: "python /workspace/finetune.py",
                usedMemoryMb: 20100,
                ownershipClass: "docker_container",
                slurmJobId: "",
                slurmPartition: "",
                containerId: "a1b2c3d4e5f6",
                containerName: "/Others-Training",
                containerImage: "pytorch/pytorch:2.4-cuda12.4",
                inferredOwner: "bob",
                isProtected: true,
                protectedPattern: "/Others-Training",
              },
            ],
          },
          {
            index: 3,
            uuid: "GPU-mock-3",
            name: "NVIDIA GeForce RTX 4090",
            pciBusId: "0000:b3:00.0",
            memoryUsedMb: 9216,
            memoryTotalMb: 24564,
            memoryFreeMb: 15348,
            utilizationGpuPercent: 0,
            utilizationMemoryPercent: 1,
            temperatureC: 39,
            powerDrawW: 45,
            powerLimitW: 450,
            ownershipClass: "host_process",
            ownerUser: "charlie",
            ownerDisplayName: "Charlie Wang",
            slurmJobId: "",
            slurmPartition: "",
            containerName: "",
            containerImage: "",
            isProtected: false,
            idleWarning: true,
            idleHoldingMinutes: 48,
            faultReason: "",
            activeLeaseId: "",
            activeLeaseUser: "",
            processes: [
              {
                pid: 62018,
                uid: 2003,
                username: "charlie",
                displayName: "Charlie Wang",
                command: "jupyter-notebook --port=8888",
                usedMemoryMb: 9216,
                ownershipClass: "host_process",
                slurmJobId: "",
                slurmPartition: "",
                containerId: "",
                containerName: "",
                containerImage: "",
                inferredOwner: "charlie",
                isProtected: false,
                protectedPattern: "",
              },
            ],
          },
        ],
        hardwareFaults: [],
        protectedServices: [
          {
            name: "slurmctld",
            kind: "systemd",
            status: "healthy",
            matchedPattern: "slurm*",
            detail: "active (running)",
          },
          {
            name: "/Others-Training",
            kind: "docker",
            status: "healthy",
            matchedPattern: "/Others-Training",
            detail: "pytorch/pytorch:2.4-cuda12.4 (Up 3 days)",
          },
        ],
      },
    ],
    storageGuidance: {
      quotaChecked: true,
      username: "test",
      usedGb: 42,
      softGb: 80,
      hardGb: 120,
      status: "ok",
      nearOrOverQuota: false,
      warningMessage: "",
      sharedCacheEnv: {
        HF_HOME: "/mnt/storage/datasets/hf_cache",
        TORCH_HOME: "/mnt/storage/datasets/torch_cache",
        UV_CACHE_DIR: "/mnt/storage/datasets/uv_cache",
        UV_LINK_MODE: "hardlink",
      },
    },
    protectedPatterns: ["scow-*", "slapd", "slurm*", "sub2api*", "mihomo*", "/Others-Training"],
  }),

  recommendGpus: async ({ body }) => ({
    enabled: true,
    cluster: body.cluster || "hpc01",
    mode: body.mode,
    best: {
      nodeName: "gpu-node-01",
      host: "10.0.0.10",
      partition: "gpu",
      recommendedGpuIndices: [0],
      cudaVisibleDevices: "0",
      forbiddenGpuIndices: [1, 2, 3],
      gpuModel: "NVIDIA GeForce RTX 4090",
      minFreeVramMb: 24564,
      hostRamAvailableMb: 184320,
      dataDiskFreeGb: 9830.4,
      rootDiskFreeGb: 320,
      ompNumThreads: 4,
      mklNumThreads: 4,
      scoreBreakdown: {
        healthPolicyScore: 32,
        vramArchScore: 25,
        ramDiskQuotaScore: 25,
        costBalanceScore: 11.5,
        totalScore: 93.5,
      },
      envVars: {
        CUDA_VISIBLE_DEVICES: "0",
        OMP_NUM_THREADS: "4",
        MKL_NUM_THREADS: "4",
        HF_HOME: "/mnt/storage/datasets/hf_cache",
        TORCH_HOME: "/mnt/storage/datasets/torch_cache",
      },
      launchSnippet: body.mode === "container"
        ? "docker run --rm -it --gpus '\"device=0\"' "
          + "-e HF_HOME=\"/mnt/storage/datasets/hf_cache\" <your-image:tag> python train.py"
        : "#!/usr/bin/env bash\n#SBATCH --partition=gpu\n#SBATCH --nodelist=gpu-node-01\n"
          + "#SBATCH --gres=gpu:1\nexport HF_HOME=\"/mnt/storage/datasets/hf_cache\"\npython train.py",
      warnings: ["Avoid GPU index(es) [1,2,3] on gpu-node-01 (shadow-occupied, protected, leased, or faulted)."],
      reasons: ["Selected 1 GPU(s) [0] (NVIDIA GeForce RTX 4090) with >= 24564 MiB free VRAM"],
    },
    candidates: [],
    rejectedNodes: [],
    warnings: [],
  }),

  runGpuDoctor: async () => ({
    enabled: true,
    cluster: "hpc01",
    checkedAt: new Date().toISOString(),
    overallStatus: "degraded",
    criticalCount: 0,
    warningCount: 1,
    infoCount: 0,
    findings: [
      {
        severity: "warning",
        category: "idle_holding",
        nodeName: "gpu-node-01",
        gpuIndex: 3,
        subject: "charlie (Charlie Wang) [bare host process]",
        message: "GPU 3 holds 9216 MiB VRAM at 0% utilization for 48 min.",
        recommendation: "Notify owner to checkpoint or release the idle session. "
          + "OpenSCOW never auto-kills non-Slurm processes.",
        protectedService: false,
      },
    ],
    summary: {
      totalNodes: 1,
      reachableNodes: 1,
      totalGpus: 4,
      idleGpus: 1,
      slurmGpus: 1,
      dockerGpus: 1,
      hostGpus: 1,
      faultedGpus: 0,
      idleWarningGpus: 1,
      activeLeases: 1,
      queuedLeases: 1,
    },
  }),

  listGpuLeases: async () => ({
    cluster: "hpc01",
    leases: [
      {
        leaseId: "lease-mock01",
        cluster: "hpc01",
        nodeName: "gpu-node-01",
        gpuIndices: [2],
        requesterUserId: "bob",
        requesterName: "Bob Li",
        accountName: "lab_ai",
        purpose: "LoRA fine-tuning interactive debug",
        workloadMode: "container",
        status: "active",
        priority: 0,
        durationMinutes: 240,
        yieldWilling: true,
        yieldFlagPath: "/tmp/YIELD_GPU_bob.flag",
        createdAt: new Date(Date.now() - 3600_000).toISOString(),
        activatedAt: new Date(Date.now() - 3600_000).toISOString(),
        expiresAt: new Date(Date.now() + 3 * 3600_000).toISOString(),
        releasedAt: "",
        releaseResidueChecked: false,
        releaseOverrideBy: "",
        releaseOverrideReason: "",
        queuePosition: 0,
      },
    ],
  }),

  requestGpuLease: async ({ body }) => ({
    lease: {
      leaseId: "lease-new01",
      cluster: body.cluster || "hpc01",
      nodeName: body.nodeName,
      gpuIndices: body.gpuIndices,
      requesterUserId: body.requesterUserId || "test",
      requesterName: "testuser",
      accountName: body.accountName || "",
      purpose: body.purpose,
      workloadMode: body.workloadMode,
      status: "active",
      priority: body.priority ?? 0,
      durationMinutes: body.durationMinutes ?? 240,
      yieldWilling: Boolean(body.yieldWilling),
      yieldFlagPath: body.yieldFlagPath || "",
      createdAt: new Date().toISOString(),
      activatedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + (body.durationMinutes ?? 240) * 60_000).toISOString(),
      releasedAt: "",
      releaseResidueChecked: false,
      releaseOverrideBy: "",
      releaseOverrideReason: "",
      queuePosition: 0,
    },
    warnings: [],
  }),

  releaseGpuLease: async ({ body }) => ({
    released: true,
    lease: {
      leaseId: body.leaseId,
      cluster: "hpc01",
      nodeName: "gpu-node-01",
      gpuIndices: [2],
      requesterUserId: "bob",
      requesterName: "Bob Li",
      accountName: "lab_ai",
      purpose: "LoRA fine-tuning interactive debug",
      workloadMode: "container",
      status: "released",
      priority: 0,
      durationMinutes: 240,
      yieldWilling: true,
      yieldFlagPath: "/tmp/YIELD_GPU_bob.flag",
      createdAt: new Date(Date.now() - 3600_000).toISOString(),
      activatedAt: new Date(Date.now() - 3600_000).toISOString(),
      expiresAt: new Date(Date.now() + 3 * 3600_000).toISOString(),
      releasedAt: new Date().toISOString(),
      releaseResidueChecked: true,
      releaseOverrideBy: body.forceOverride ? "test" : "",
      releaseOverrideReason: body.overrideReason || "",
      queuePosition: 0,
    },
    remainingProcesses: [],
    message: `Lease ${body.leaseId} verified with 0 remaining compute PIDs and released cleanly.`,
    promotedLeaseIds: [],
  }),

  cancelGpuLease: async ({ body }) => ({
    lease: {
      leaseId: body.leaseId,
      cluster: "hpc01",
      nodeName: "gpu-node-01",
      gpuIndices: [0],
      requesterUserId: "test",
      requesterName: "testuser",
      accountName: "",
      purpose: "",
      workloadMode: "container",
      status: "cancelled",
      priority: 0,
      durationMinutes: 240,
      yieldWilling: false,
      yieldFlagPath: "",
      createdAt: new Date().toISOString(),
      activatedAt: "",
      expiresAt: "",
      releasedAt: new Date().toISOString(),
      releaseResidueChecked: false,
      releaseOverrideBy: "",
      releaseOverrideReason: "",
      queuePosition: 0,
    },
    promotedLeaseIds: [],
  }),

  getGpuLeaseAudit: async () => ({
    entries: [
      {
        id: 1,
        leaseId: "lease-mock01",
        cluster: "hpc01",
        action: "activated",
        actorUserId: "bob",
        actorRole: "user",
        details: "{\"nodeName\":\"gpu-node-01\",\"gpuIndices\":[2]}",
        createdAt: new Date(Date.now() - 3600_000).toISOString(),
      },
    ],
  }),

};

export const MOCK_USER_INFO = {
  tenant: "default",
  name: "testuser",
  identityId: "123",
  token: "123",
  // accountAffiliations: [],
  // platformRoles: [],
  tenantRoles: [TenantRole.TENANT_ADMIN, TenantRole.TENANT_FINANCE],
  platformRoles: [PlatformRole.PLATFORM_FINANCE, PlatformRole.PLATFORM_ADMIN],
  accountAffiliations: [
    { accountName: "hpc2001213077", role: UserRole.ADMIN },
    { accountName: "hpc2001213075", role: UserRole.USER },
  ],
  createTime:"2023-08-03T03:47:23.485Z",
} as UserInfo;

export const MOCK_USER_STATUS: GetUserStatusResponse = {
  storageQuotas: {
    "WM2": 100,
    "WM1": 200,
  },
  accountStatuses: {
    "hpc1": { userStatus: UserStatus.BLOCKED, accountBlocked: false },
    "hpc2": { userStatus: UserStatus.BLOCKED, accountBlocked: true,
      jobChargeLimit: numberToMoney(10),
      usedJobCharge: numberToMoney(2),
    },
  },
};


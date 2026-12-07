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

export interface AdminConfigFile {
  baseUrl?: string;
  username?: string;
  token?: string;
  quotaPath?: string;
}

export interface AdminGlobalOptions {
  json: boolean;
  dryRun: boolean;
  url?: string;
  token?: string;
  quotaPath?: string;
  adminConfig?: string;
}

export interface ResolvedAdminContext {
  baseUrl?: string;
  username?: string;
  token?: string;
  quotaPath: string;
  configPath: string;
  json: boolean;
  dryRun: boolean;
}

export interface DryRunRequestPlan {
  dryRun: true;
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: unknown;
  note?: string;
}

export interface DryRunMultiStepPlan {
  dryRun: true;
  steps: {
    step: string;
    method: string;
    url: string;
    headers: Record<string, string>;
    body?: unknown;
  }[];
}

export interface Money {
  positive: boolean;
  yuan: number;
  decimalPlace: number;
}

export interface PlatformUserInfo {
  userId: string;
  name: string;
  availableAccounts?: string[];
  tenantName: string;
  createTime?: string;
  platformRoles?: number[];
  email?: string;
}

export interface GetAllUsersResponse {
  totalCount: number;
  platformUsers: PlatformUserInfo[];
}

export interface AdminAccountInfo {
  tenantName: string;
  accountName: string;
  userCount: number;
  blocked: boolean;
  state?: number;
  displayedState?: number;
  isInWhitelist?: boolean;
  ownerId: string;
  ownerName: string;
  comment: string;
  balance: Money;
  blockThresholdAmount?: Money;
  defaultBlockThresholdAmount: Money;
}

export interface GetAllAccountsResponse {
  results: AdminAccountInfo[];
}

export interface WhitelistedAccount {
  accountName: string;
  ownerId: string;
  ownerName: string;
  addTime?: string;
  operatorId: string;
  comment: string;
  balance?: Money;
  expirationTime?: string;
}

export interface GetWhitelistedAccountsResponse {
  results: WhitelistedAccount[];
}

export interface QuotaDiskInfo {
  path: string;
  totalGb: number;
  usedGb: number;
  freeGb: number;
  usedPercent: number;
}

export interface QuotaUserInfo {
  username: string;
  name: string;
  uid: number;
  homeDir: string;
  homeExists: boolean;
  accounts: string[];
  usedGb: number;
  softGb: number;
  hardGb: number;
  blockStatus: string;
  fileStatus: string;
  blockGrace: string;
  fileUsed: number;
  fileSoft: number;
  fileHard: number;
  initialized: boolean;
}

export interface QuotaListResponse {
  updatedAt: string;
  disks: QuotaDiskInfo[];
  users: QuotaUserInfo[];
}

export interface QuotaSetResponse {
  ok: boolean;
  username: string;
  softGb: number;
  hardGb: number;
}

export interface QuotaSyncDefaultsResponse {
  ok: boolean;
  initialized: string[];
}

export interface RunningJob {
  cluster?: string;
  jobId: string;
  partition: string;
  name: string;
  user: string;
  state: string;
  runningTime: string;
  nodes: string;
  nodesOrReason: string;
  account: string;
  cores: string;
  gpus: string;
  qos: string;
  submissionTime: string;
  timeLimit: string;
  workingDir: string;
}

export interface GetRunningJobsResponse {
  results: RunningJob[];
}

export interface SimpleClusterInfo {
  clusterId: string;
  displayName: string | Record<string, string>;
  priority: number;
}

export interface GetSimpleClustersInfoResponse {
  clustersInfo: Record<string, SimpleClusterInfo>;
}

export interface ClusterRuntimeInfo {
  clusterId: string;
  activationStatus?: number;
  lastActivationOperation?: {
    operatorId?: string;
    deactivationComment?: string;
  };
  operatorId?: string;
  operatorName?: string;
  deactivationComment?: string;
  updateTime?: string;
  hpcEnabled?: boolean;
}

export interface GetClustersRuntimeInfoResponse {
  results: ClusterRuntimeInfo[];
}

export interface OperationLogItem {
  operationLogId: number;
  operatorUserId: string;
  operatorUserName: string;
  operatorIp: string;
  operationResult: number;
  operationTime?: string;
  operationEvent?: Record<string, unknown>;
  customEventType?: string;
}

export interface GetOperationLogsResponse {
  results: OperationLogItem[];
  totalCount: number;
}

export interface ValidateTokenUserInfo {
  identityId: string;
  name: string;
  tenant: string;
  platformRoles: number[];
  tenantRoles: number[];
  accountAffiliations: {
    accountName: string;
    role: number;
  }[];
}

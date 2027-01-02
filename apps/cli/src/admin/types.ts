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

export interface GpuProcessCliInfo {
  pid: number;
  uid: number;
  username: string;
  displayName: string;
  command: string;
  usedMemoryMb: number;
  ownershipClass: string;
  slurmJobId: string;
  slurmPartition: string;
  containerId: string;
  containerName: string;
  containerImage: string;
  inferredOwner: string;
  isProtected: boolean;
  protectedPattern: string;
}

export interface GpuDeviceCliInfo {
  index: number;
  uuid: string;
  name: string;
  pciBusId: string;
  memoryUsedMb: number;
  memoryTotalMb: number;
  memoryFreeMb: number;
  utilizationGpuPercent: number;
  utilizationMemoryPercent: number;
  temperatureC: number;
  powerDrawW: number;
  powerLimitW: number;
  ownershipClass: string;
  ownerUser: string;
  ownerDisplayName: string;
  slurmJobId: string;
  slurmPartition: string;
  containerName: string;
  containerImage: string;
  isProtected: boolean;
  idleWarning: boolean;
  idleHoldingMinutes: number;
  faultReason: string;
  activeLeaseId: string;
  activeLeaseUser: string;
  processes: GpuProcessCliInfo[];
}

export interface NodeDiskCliInfo {
  mountPoint: string;
  filesystem: string;
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  usePercent: number;
  isRoot: boolean;
  isDataMount: boolean;
  belowSafetyMargin: boolean;
  safetyMarginGb: number;
}

export interface NodeGpuCliTelemetry {
  nodeName: string;
  host: string;
  partition: string;
  costWeight: number;
  reachable: boolean;
  errorMessage: string;
  collectedAt: string;
  hostRamTotalMb: number;
  hostRamAvailableMb: number;
  hostRamBelowMargin: boolean;
  disks: NodeDiskCliInfo[];
  gpus: GpuDeviceCliInfo[];
  hardwareFaults: {
    nodeName: string;
    pciBusId: string;
    source: string;
    xidCode: number;
    severity: string;
    message: string;
  }[];
  protectedServices: {
    name: string;
    kind: string;
    status: string;
    matchedPattern: string;
    detail: string;
  }[];
}

export interface GpuStatusCliResponse {
  enabled: boolean;
  cluster: string;
  collectedAt: string;
  summary: {
    totalNodes: number;
    reachableNodes: number;
    totalGpus: number;
    idleGpus: number;
    slurmGpus: number;
    dockerGpus: number;
    hostGpus: number;
    faultedGpus: number;
    idleWarningGpus: number;
    activeLeases: number;
    queuedLeases: number;
  };
  nodes: NodeGpuCliTelemetry[];
  storageGuidance?: {
    quotaChecked: boolean;
    username: string;
    usedGb: number;
    softGb: number;
    hardGb: number;
    status: string;
    nearOrOverQuota: boolean;
    warningMessage: string;
    sharedCacheEnv: Record<string, string>;
  };
  protectedPatterns: string[];
}

export interface GpuRecommendCliCandidate {
  nodeName: string;
  host: string;
  partition: string;
  recommendedGpuIndices: number[];
  cudaVisibleDevices: string;
  forbiddenGpuIndices: number[];
  gpuModel: string;
  minFreeVramMb: number;
  hostRamAvailableMb: number;
  dataDiskFreeGb: number;
  rootDiskFreeGb: number;
  ompNumThreads: number;
  mklNumThreads: number;
  scoreBreakdown: {
    healthPolicyScore: number;
    vramArchScore: number;
    ramDiskQuotaScore: number;
    costBalanceScore: number;
    totalScore: number;
  };
  envVars: Record<string, string>;
  launchSnippet: string;
  warnings: string[];
  reasons: string[];
}

export interface GpuRecommendCliResponse {
  enabled: boolean;
  cluster: string;
  mode: string;
  best?: GpuRecommendCliCandidate;
  candidates: GpuRecommendCliCandidate[];
  rejectedNodes: { nodeName: string; reason: string }[];
  warnings: string[];
}

export interface GpuDoctorCliResponse {
  enabled: boolean;
  cluster: string;
  checkedAt: string;
  overallStatus: string;
  criticalCount: number;
  warningCount: number;
  infoCount: number;
  findings: {
    severity: string;
    category: string;
    nodeName: string;
    gpuIndex?: number;
    subject: string;
    message: string;
    recommendation: string;
    protectedService: boolean;
  }[];
  summary: GpuStatusCliResponse["summary"];
}

export interface GpuLeaseCliInfo {
  leaseId: string;
  cluster: string;
  nodeName: string;
  gpuIndices: number[];
  requesterUserId: string;
  requesterName: string;
  accountName: string;
  purpose: string;
  workloadMode: string;
  status: string;
  priority: number;
  durationMinutes: number;
  yieldWilling: boolean;
  yieldFlagPath: string;
  createdAt: string;
  activatedAt: string;
  expiresAt: string;
  releasedAt: string;
  releaseResidueChecked: boolean;
  releaseOverrideBy: string;
  releaseOverrideReason: string;
  queuePosition: number;
}

export interface GpuLeaseListCliResponse {
  cluster: string;
  leases: GpuLeaseCliInfo[];
}

export interface GpuLeaseRequestCliResponse {
  lease: GpuLeaseCliInfo;
  warnings: string[];
}

export interface GpuLeaseReleaseCliResponse {
  released: boolean;
  lease: GpuLeaseCliInfo;
  remainingProcesses: GpuProcessCliInfo[];
  message: string;
  promotedLeaseIds: string[];
}

export interface GpuLeaseCancelCliResponse {
  lease: GpuLeaseCliInfo;
  promotedLeaseIds: string[];
}

export interface GpuLeaseAuditCliResponse {
  entries: {
    id: number;
    leaseId: string;
    cluster: string;
    action: string;
    actorUserId: string;
    actorRole: string;
    details: string;
    createdAt: string;
  }[];
}

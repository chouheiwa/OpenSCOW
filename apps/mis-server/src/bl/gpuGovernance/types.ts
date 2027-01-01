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

export type GpuOwnershipClass =
  | "idle"
  | "slurm_job"
  | "docker_container"
  | "host_process"
  | "hardware_fault";

export type GpuProcessOwnershipClass =
  | "slurm_job"
  | "docker_container"
  | "host_process";

export type GpuLeaseStatus =
  | "queued"
  | "active"
  | "releasing"
  | "released"
  | "expired"
  | "cancelled";

export type GpuLeaseWorkloadMode = "container" | "slurm" | "exclusive";

export interface GpuProcessRecord {
  pid: number;
  uid: number;
  username: string;
  displayName: string;
  command: string;
  usedMemoryMb: number;
  ownershipClass: GpuProcessOwnershipClass;
  slurmJobId: string;
  slurmPartition: string;
  containerId: string;
  containerName: string;
  containerImage: string;
  inferredOwner: string;
  isProtected: boolean;
  protectedPattern: string;
}

export interface GpuDeviceRecord {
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
  ownershipClass: GpuOwnershipClass;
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
  processes: GpuProcessRecord[];
}

export interface NodeDiskRecord {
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

export interface HardwareFaultRecord {
  nodeName: string;
  pciBusId: string;
  source: "xid" | "pci_rev_ff" | "nvidia_smi_error";
  xidCode: number;
  severity: "critical" | "warning";
  message: string;
}

export interface ProtectedServiceRecord {
  name: string;
  kind: "systemd" | "docker" | "process";
  status: "healthy" | "missing" | "degraded";
  matchedPattern: string;
  detail: string;
}

export interface NodeTelemetryRecord {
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
  disks: NodeDiskRecord[];
  gpus: GpuDeviceRecord[];
  hardwareFaults: HardwareFaultRecord[];
  protectedServices: ProtectedServiceRecord[];
}

export interface GpuTelemetrySummaryRecord {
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
}

export interface UserStorageGuidanceRecord {
  quotaChecked: boolean;
  username: string;
  usedGb: number;
  softGb: number;
  hardGb: number;
  status: string;
  nearOrOverQuota: boolean;
  warningMessage: string;
  sharedCacheEnv: Record<string, string>;
}

export interface GpuLeaseRecord {
  leaseId: string;
  cluster: string;
  nodeName: string;
  gpuIndices: number[];
  requesterUserId: string;
  requesterName: string;
  accountName: string;
  purpose: string;
  workloadMode: GpuLeaseWorkloadMode;
  status: GpuLeaseStatus;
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

export interface GpuLeaseAuditRecord {
  id: number;
  leaseId: string;
  cluster: string;
  action: string;
  actorUserId: string;
  actorRole: string;
  details: string;
  createdAt: string;
}

export interface RecommendScoreBreakdownRecord {
  healthPolicyScore: number;
  vramArchScore: number;
  ramDiskQuotaScore: number;
  costBalanceScore: number;
  totalScore: number;
}

export interface GpuRecommendationCandidateRecord {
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
  scoreBreakdown: RecommendScoreBreakdownRecord;
  envVars: Record<string, string>;
  launchSnippet: string;
  warnings: string[];
  reasons: string[];
}

export interface RejectedNodeRecord {
  nodeName: string;
  reason: string;
}

export interface GpuDoctorFindingRecord {
  severity: "critical" | "warning" | "info";
  category:
    | "hardware_fault"
    | "idle_holding"
    | "protected_service"
    | "disk_margin"
    | "ram_margin"
    | "lease_hygiene"
    | "node_unreachable";
  nodeName: string;
  gpuIndex?: number;
  subject: string;
  message: string;
  recommendation: string;
  protectedService: boolean;
}

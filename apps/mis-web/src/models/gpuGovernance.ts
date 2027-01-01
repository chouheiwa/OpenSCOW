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

import { Static, Type } from "@sinclair/typebox";

export const GpuProcessInfoSchema = Type.Object({
  pid: Type.Number(),
  uid: Type.Number(),
  username: Type.String(),
  displayName: Type.String(),
  command: Type.String(),
  usedMemoryMb: Type.Number(),
  ownershipClass: Type.String(),
  slurmJobId: Type.String(),
  slurmPartition: Type.String(),
  containerId: Type.String(),
  containerName: Type.String(),
  containerImage: Type.String(),
  inferredOwner: Type.String(),
  isProtected: Type.Boolean(),
  protectedPattern: Type.String(),
});
export type GpuProcessInfo = Static<typeof GpuProcessInfoSchema>;

export const GpuDeviceTelemetrySchema = Type.Object({
  index: Type.Number(),
  uuid: Type.String(),
  name: Type.String(),
  pciBusId: Type.String(),
  memoryUsedMb: Type.Number(),
  memoryTotalMb: Type.Number(),
  memoryFreeMb: Type.Number(),
  utilizationGpuPercent: Type.Number(),
  utilizationMemoryPercent: Type.Number(),
  temperatureC: Type.Number(),
  powerDrawW: Type.Number(),
  powerLimitW: Type.Number(),
  ownershipClass: Type.String(),
  ownerUser: Type.String(),
  ownerDisplayName: Type.String(),
  slurmJobId: Type.String(),
  slurmPartition: Type.String(),
  containerName: Type.String(),
  containerImage: Type.String(),
  isProtected: Type.Boolean(),
  idleWarning: Type.Boolean(),
  idleHoldingMinutes: Type.Number(),
  faultReason: Type.String(),
  activeLeaseId: Type.String(),
  activeLeaseUser: Type.String(),
  processes: Type.Array(GpuProcessInfoSchema),
});
export type GpuDeviceTelemetry = Static<typeof GpuDeviceTelemetrySchema>;

export const NodeDiskHeadroomSchema = Type.Object({
  mountPoint: Type.String(),
  filesystem: Type.String(),
  totalBytes: Type.Number(),
  usedBytes: Type.Number(),
  availableBytes: Type.Number(),
  usePercent: Type.Number(),
  isRoot: Type.Boolean(),
  isDataMount: Type.Boolean(),
  belowSafetyMargin: Type.Boolean(),
  safetyMarginGb: Type.Number(),
});
export type NodeDiskHeadroom = Static<typeof NodeDiskHeadroomSchema>;

export const HardwareFaultInfoSchema = Type.Object({
  nodeName: Type.String(),
  pciBusId: Type.String(),
  source: Type.String(),
  xidCode: Type.Number(),
  severity: Type.String(),
  message: Type.String(),
});
export type HardwareFaultInfo = Static<typeof HardwareFaultInfoSchema>;

export const ProtectedServiceStatusSchema = Type.Object({
  name: Type.String(),
  kind: Type.String(),
  status: Type.String(),
  matchedPattern: Type.String(),
  detail: Type.String(),
});
export type ProtectedServiceStatus = Static<typeof ProtectedServiceStatusSchema>;

export const NodeGpuTelemetrySchema = Type.Object({
  nodeName: Type.String(),
  host: Type.String(),
  partition: Type.String(),
  costWeight: Type.Number(),
  reachable: Type.Boolean(),
  errorMessage: Type.String(),
  collectedAt: Type.String(),
  hostRamTotalMb: Type.Number(),
  hostRamAvailableMb: Type.Number(),
  hostRamBelowMargin: Type.Boolean(),
  disks: Type.Array(NodeDiskHeadroomSchema),
  gpus: Type.Array(GpuDeviceTelemetrySchema),
  hardwareFaults: Type.Array(HardwareFaultInfoSchema),
  protectedServices: Type.Array(ProtectedServiceStatusSchema),
});
export type NodeGpuTelemetry = Static<typeof NodeGpuTelemetrySchema>;

export const GpuTelemetrySummarySchema = Type.Object({
  totalNodes: Type.Number(),
  reachableNodes: Type.Number(),
  totalGpus: Type.Number(),
  idleGpus: Type.Number(),
  slurmGpus: Type.Number(),
  dockerGpus: Type.Number(),
  hostGpus: Type.Number(),
  faultedGpus: Type.Number(),
  idleWarningGpus: Type.Number(),
  activeLeases: Type.Number(),
  queuedLeases: Type.Number(),
});
export type GpuTelemetrySummary = Static<typeof GpuTelemetrySummarySchema>;

export const UserStorageGuidanceSchema = Type.Object({
  quotaChecked: Type.Boolean(),
  username: Type.String(),
  usedGb: Type.Number(),
  softGb: Type.Number(),
  hardGb: Type.Number(),
  status: Type.String(),
  nearOrOverQuota: Type.Boolean(),
  warningMessage: Type.String(),
  sharedCacheEnv: Type.Record(Type.String(), Type.String()),
});
export type UserStorageGuidance = Static<typeof UserStorageGuidanceSchema>;

export const GpuTelemetryResponseSchema = Type.Object({
  enabled: Type.Boolean(),
  cluster: Type.String(),
  collectedAt: Type.String(),
  summary: GpuTelemetrySummarySchema,
  nodes: Type.Array(NodeGpuTelemetrySchema),
  storageGuidance: Type.Optional(UserStorageGuidanceSchema),
  protectedPatterns: Type.Array(Type.String()),
});
export type GpuTelemetryResponse = Static<typeof GpuTelemetryResponseSchema>;

export const RecommendScoreBreakdownSchema = Type.Object({
  healthPolicyScore: Type.Number(),
  vramArchScore: Type.Number(),
  ramDiskQuotaScore: Type.Number(),
  costBalanceScore: Type.Number(),
  totalScore: Type.Number(),
});

export const GpuRecommendationCandidateSchema = Type.Object({
  nodeName: Type.String(),
  host: Type.String(),
  partition: Type.String(),
  recommendedGpuIndices: Type.Array(Type.Number()),
  cudaVisibleDevices: Type.String(),
  forbiddenGpuIndices: Type.Array(Type.Number()),
  gpuModel: Type.String(),
  minFreeVramMb: Type.Number(),
  hostRamAvailableMb: Type.Number(),
  dataDiskFreeGb: Type.Number(),
  rootDiskFreeGb: Type.Number(),
  ompNumThreads: Type.Number(),
  mklNumThreads: Type.Number(),
  scoreBreakdown: RecommendScoreBreakdownSchema,
  envVars: Type.Record(Type.String(), Type.String()),
  launchSnippet: Type.String(),
  warnings: Type.Array(Type.String()),
  reasons: Type.Array(Type.String()),
});
export type GpuRecommendationCandidate = Static<typeof GpuRecommendationCandidateSchema>;

export const RejectedNodeReasonSchema = Type.Object({
  nodeName: Type.String(),
  reason: Type.String(),
});

export const RecommendGpusResponseSchema = Type.Object({
  enabled: Type.Boolean(),
  cluster: Type.String(),
  mode: Type.String(),
  best: Type.Optional(GpuRecommendationCandidateSchema),
  candidates: Type.Array(GpuRecommendationCandidateSchema),
  rejectedNodes: Type.Array(RejectedNodeReasonSchema),
  storageGuidance: Type.Optional(UserStorageGuidanceSchema),
  warnings: Type.Array(Type.String()),
});
export type RecommendGpusResponse = Static<typeof RecommendGpusResponseSchema>;

export const GpuDoctorFindingSchema = Type.Object({
  severity: Type.String(),
  category: Type.String(),
  nodeName: Type.String(),
  gpuIndex: Type.Optional(Type.Number()),
  subject: Type.String(),
  message: Type.String(),
  recommendation: Type.String(),
  protectedService: Type.Boolean(),
});
export type GpuDoctorFinding = Static<typeof GpuDoctorFindingSchema>;

export const RunGpuDoctorResponseSchema = Type.Object({
  enabled: Type.Boolean(),
  cluster: Type.String(),
  checkedAt: Type.String(),
  overallStatus: Type.String(),
  criticalCount: Type.Number(),
  warningCount: Type.Number(),
  infoCount: Type.Number(),
  findings: Type.Array(GpuDoctorFindingSchema),
  summary: GpuTelemetrySummarySchema,
});
export type RunGpuDoctorResponse = Static<typeof RunGpuDoctorResponseSchema>;

export const GpuLeaseInfoSchema = Type.Object({
  leaseId: Type.String(),
  cluster: Type.String(),
  nodeName: Type.String(),
  gpuIndices: Type.Array(Type.Number()),
  requesterUserId: Type.String(),
  requesterName: Type.String(),
  accountName: Type.String(),
  purpose: Type.String(),
  workloadMode: Type.String(),
  status: Type.String(),
  priority: Type.Number(),
  durationMinutes: Type.Number(),
  yieldWilling: Type.Boolean(),
  yieldFlagPath: Type.String(),
  createdAt: Type.String(),
  activatedAt: Type.String(),
  expiresAt: Type.String(),
  releasedAt: Type.String(),
  releaseResidueChecked: Type.Boolean(),
  releaseOverrideBy: Type.String(),
  releaseOverrideReason: Type.String(),
  queuePosition: Type.Number(),
});
export type GpuLeaseInfo = Static<typeof GpuLeaseInfoSchema>;

export const GpuLeaseAuditEntrySchema = Type.Object({
  id: Type.Number(),
  leaseId: Type.String(),
  cluster: Type.String(),
  action: Type.String(),
  actorUserId: Type.String(),
  actorRole: Type.String(),
  details: Type.String(),
  createdAt: Type.String(),
});
export type GpuLeaseAuditEntry = Static<typeof GpuLeaseAuditEntrySchema>;

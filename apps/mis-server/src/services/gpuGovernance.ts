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

import { plugin } from "@ddadaal/tsgrpc-server";
import {
  GpuGovernanceServiceServer,
  GpuGovernanceServiceService,
} from "@scow/protos/build/server/gpu_governance";
import {
  collectClusterTelemetryLive,
  createLiveLeaseManager,
  mapGpuLeaseErrorToServiceError,
  recommendGpus,
  resolveGpuClusterContext,
  resolveUserStorageGuidance,
  runGpuDoctorAudit,
  summarizeClusterTelemetry,
} from "src/bl/gpuGovernance";
import { GpuLeaseWorkloadMode } from "src/bl/gpuGovernance/types";
import { GpuLease } from "src/entities/GpuLease";

export const gpuGovernanceServiceServer = plugin((server) => {
  server.addService<GpuGovernanceServiceServer>(GpuGovernanceServiceService, {
    getGpuTelemetry: async ({ request, em, logger }) => {
      const ctx = await resolveGpuClusterContext(em, logger, request.cluster);
      if (!ctx.config.enabled) {
        return [{
          enabled: false,
          cluster: ctx.clusterId,
          collectedAt: new Date().toISOString(),
          summary: {
            totalNodes: 0,
            reachableNodes: 0,
            totalGpus: 0,
            idleGpus: 0,
            slurmGpus: 0,
            dockerGpus: 0,
            hostGpus: 0,
            faultedGpus: 0,
            idleWarningGpus: 0,
            activeLeases: 0,
            queuedLeases: 0,
          },
          nodes: [],
          protectedPatterns: ctx.config.protectedPatterns,
        }];
      }

      const leaseMgr = createLiveLeaseManager({
        em,
        logger,
        config: ctx.config,
        nodes: ctx.nodes,
      });
      const leases = await leaseMgr.listLeases({ cluster: ctx.clusterId });
      const nodes = await collectClusterTelemetryLive({
        em,
        logger,
        clusterId: ctx.clusterId,
        config: ctx.config,
        nodes: ctx.nodes,
        leases,
        nodeNameFilter: request.nodeName,
        forceRefresh: request.forceRefresh,
      });
      const storageGuidance = await resolveUserStorageGuidance({
        clusterId: ctx.clusterId,
        userId: request.userId,
        config: ctx.config,
        sharedStorageConfig: ctx.sharedStorageConfig,
        nodes: ctx.nodes,
        logger,
      });

      return [{
        enabled: true,
        cluster: ctx.clusterId,
        collectedAt: new Date().toISOString(),
        summary: summarizeClusterTelemetry(nodes, leases),
        nodes,
        storageGuidance,
        protectedPatterns: ctx.config.protectedPatterns,
      }];
    },

    recommendGpus: async ({ request, em, logger }) => {
      const ctx = await resolveGpuClusterContext(em, logger, request.cluster);
      const mode: "slurm" | "container" = request.mode === "container" ? "container" : "slurm";
      if (!ctx.config.enabled) {
        return [{
          enabled: false,
          cluster: ctx.clusterId,
          mode,
          candidates: [],
          rejectedNodes: [],
          warnings: ["GPU governance is disabled in server configuration."],
        }];
      }

      const leaseMgr = createLiveLeaseManager({
        em,
        logger,
        config: ctx.config,
        nodes: ctx.nodes,
      });
      const leases = await leaseMgr.listLeases({ cluster: ctx.clusterId });
      const nodes = await collectClusterTelemetryLive({
        em,
        logger,
        clusterId: ctx.clusterId,
        config: ctx.config,
        nodes: ctx.nodes,
        leases,
      });
      const storageGuidance = await resolveUserStorageGuidance({
        clusterId: ctx.clusterId,
        userId: request.userId,
        config: ctx.config,
        sharedStorageConfig: ctx.sharedStorageConfig,
        nodes: ctx.nodes,
        logger,
      });

      const rec = recommendGpus({
        nodes,
        config: ctx.config,
        sharedStorageConfig: ctx.sharedStorageConfig,
        userId: request.userId,
        vramMb: request.vramMb,
        gpuCount: request.gpuCount,
        mode,
        preferredArchitecture: request.preferredArchitecture,
        minHostRamMb: request.minHostRamMb,
        minDataDiskGb: request.minDataDiskGb,
        preferNode: request.preferNode,
        userStorageGuidance: storageGuidance,
      });

      return [{
        enabled: true,
        cluster: ctx.clusterId,
        mode,
        best: rec.best,
        candidates: rec.candidates,
        rejectedNodes: rec.rejectedNodes,
        storageGuidance,
        warnings: rec.warnings,
      }];
    },

    runGpuDoctor: async ({ request, em, logger }) => {
      const ctx = await resolveGpuClusterContext(em, logger, request.cluster);
      if (!ctx.config.enabled) {
        return [{
          enabled: false,
          cluster: ctx.clusterId,
          checkedAt: new Date().toISOString(),
          overallStatus: "healthy",
          criticalCount: 0,
          warningCount: 0,
          infoCount: 0,
          findings: [],
          summary: {
            totalNodes: 0,
            reachableNodes: 0,
            totalGpus: 0,
            idleGpus: 0,
            slurmGpus: 0,
            dockerGpus: 0,
            hostGpus: 0,
            faultedGpus: 0,
            idleWarningGpus: 0,
            activeLeases: 0,
            queuedLeases: 0,
          },
        }];
      }

      const leaseMgr = createLiveLeaseManager({
        em,
        logger,
        config: ctx.config,
        nodes: ctx.nodes,
      });
      const leases = await leaseMgr.listLeases({ cluster: ctx.clusterId });
      const nodes = await collectClusterTelemetryLive({
        em,
        logger,
        clusterId: ctx.clusterId,
        config: ctx.config,
        nodes: ctx.nodes,
        leases,
        nodeNameFilter: request.nodeName,
        forceRefresh: true,
      });

      const report = runGpuDoctorAudit({
        nodes,
        leases,
        config: ctx.config,
      });

      return [{
        enabled: true,
        cluster: ctx.clusterId,
        checkedAt: report.checkedAt,
        overallStatus: report.overallStatus,
        criticalCount: report.criticalCount,
        warningCount: report.warningCount,
        infoCount: report.infoCount,
        findings: report.findings,
        summary: report.summary,
      }];
    },

    listGpuLeases: async ({ request, em, logger }) => {
      const ctx = await resolveGpuClusterContext(em, logger, request.cluster);
      const leaseMgr = createLiveLeaseManager({
        em,
        logger,
        config: ctx.config,
        nodes: ctx.nodes,
      });
      const leases = await leaseMgr.listLeases({
        cluster: ctx.clusterId,
        nodeName: request.nodeName,
        status: request.status,
        requesterUserId: request.requesterUserId,
      });
      return [{ cluster: ctx.clusterId, leases }];
    },

    requestGpuLease: async ({ request, em, logger }) => {
      const ctx = await resolveGpuClusterContext(em, logger, request.cluster);
      const leaseMgr = createLiveLeaseManager({
        em,
        logger,
        config: ctx.config,
        nodes: ctx.nodes,
      });
      const workloadMode: GpuLeaseWorkloadMode =
        request.workloadMode === "slurm" || request.workloadMode === "exclusive"
          ? request.workloadMode
          : "container";

      try {
        const result = await leaseMgr.requestLease({
          cluster: ctx.clusterId,
          nodeName: request.nodeName,
          gpuIndices: request.gpuIndices,
          requesterUserId: request.requesterUserId,
          requesterName: request.requesterName,
          accountName: request.accountName,
          purpose: request.purpose,
          workloadMode,
          durationMinutes: request.durationMinutes,
          yieldWilling: request.yieldWilling,
          yieldFlagPath: request.yieldFlagPath,
          priority: request.priority,
          actorUserId: request.actorUserId,
          actorRole: request.actorRole,
        });
        return [result];
      } catch (err) {
        throw mapGpuLeaseErrorToServiceError(err);
      }
    },

    releaseGpuLease: async ({ request, em, logger }) => {
      const existing = await em.findOne(GpuLease, { leaseId: request.leaseId });
      const ctx = await resolveGpuClusterContext(em, logger, existing?.cluster);
      const leaseMgr = createLiveLeaseManager({
        em,
        logger,
        config: ctx.config,
        nodes: ctx.nodes,
      });
      try {
        const result = await leaseMgr.releaseLease({
          leaseId: request.leaseId,
          actorUserId: request.actorUserId,
          actorRole: request.actorRole,
          isAdmin: request.isAdmin,
          forceOverride: request.forceOverride,
          overrideReason: request.overrideReason,
        });
        return [result];
      } catch (err) {
        throw mapGpuLeaseErrorToServiceError(err);
      }
    },

    cancelGpuLease: async ({ request, em, logger }) => {
      const existing = await em.findOne(GpuLease, { leaseId: request.leaseId });
      const ctx = await resolveGpuClusterContext(em, logger, existing?.cluster);
      const leaseMgr = createLiveLeaseManager({
        em,
        logger,
        config: ctx.config,
        nodes: ctx.nodes,
      });
      try {
        const result = await leaseMgr.cancelLease({
          leaseId: request.leaseId,
          actorUserId: request.actorUserId,
          actorRole: request.actorRole,
          isAdmin: request.isAdmin,
          reason: request.reason,
        });
        return [result];
      } catch (err) {
        throw mapGpuLeaseErrorToServiceError(err);
      }
    },

    getGpuLeaseAuditTrail: async ({ request, em, logger }) => {
      const ctx = await resolveGpuClusterContext(em, logger, request.cluster);
      const leaseMgr = createLiveLeaseManager({
        em,
        logger,
        config: ctx.config,
        nodes: ctx.nodes,
      });
      const entries = await leaseMgr.getAuditTrail({
        leaseId: request.leaseId,
        cluster: request.cluster ? ctx.clusterId : undefined,
        requesterUserId: request.requesterUserId,
        limit: request.limit,
      });
      return [{ entries }];
    },
  });
});

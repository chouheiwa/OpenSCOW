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

import { validateObject } from "@scow/lib-config";
import {
  DEFAULT_PROTECTED_PATTERNS,
  GpuGovernanceConfigSchema,
  isGpuGovernanceEnabled,
  normalizeGpuNodeConfig,
  resolveGpuGovernanceConfig,
} from "src/gpuGovernance";

describe("gpuGovernance config schema", () => {
  it("resolves safe defaults when disabled or omitted", () => {
    const resolved = resolveGpuGovernanceConfig(undefined, undefined);
    expect(resolved.enabled).toBe(false);
    expect(resolved.idleDetection).toEqual({
      vramThresholdMiB: 4096,
      utilizationThresholdPercent: 3,
      sustainedMinutes: 30,
    });
    expect(resolved.safetyMargins).toEqual({
      minFreeRootGb: 20,
      minFreeDataDiskGb: 50,
      minFreeHostRamGb: 16,
      rootMountPoint: "/",
      dataMountPoint: "/mnt/storage",
      defaultOmpThreadsPerGpu: 4,
      maxOmpThreads: 16,
    });
    expect(resolved.protectedPatterns).toEqual(expect.arrayContaining([...DEFAULT_PROTECTED_PATTERNS]));
    expect(resolved.lease.requireZeroResidueOnRelease).toBe(true);
  });

  it("validates custom gpuGovernance config and merges protected patterns", () => {
    const validated = validateObject(GpuGovernanceConfigSchema, {
      enabled: true,
      clusterId: "hpc01",
      nodes: [
        "gpu01:22",
        { name: "gpu02", host: "10.0.0.2", partition: "a100", costWeight: 2.5 },
      ],
      idleDetection: {
        vramThresholdMiB: 8192,
        utilizationThresholdPercent: 5,
        sustainedMinutes: 45,
      },
      protectedPatterns: ["custom-infra-*"],
      sharedCacheEnvOverrides: {
        TORCH_HOME: "/mnt/storage/datasets/torch_cache",
      },
    });
    expect(validated).not.toBeInstanceOf(Error);
    if (validated instanceof Error) { return; }

    expect(isGpuGovernanceEnabled(validated)).toBe(true);
    const resolved = resolveGpuGovernanceConfig(validated, undefined);
    expect(resolved.enabled).toBe(true);
    expect(resolved.nodes).toHaveLength(2);
    expect(resolved.nodes[0]).toEqual({
      name: "gpu01",
      host: "gpu01:22",
      sshUser: "root",
      partition: "gpu",
      costWeight: 1,
    });
    expect(resolved.nodes[1]).toEqual({
      name: "gpu02",
      host: "10.0.0.2",
      sshUser: "root",
      partition: "a100",
      costWeight: 2.5,
    });
    expect(resolved.protectedPatterns).toContain("scow-*");
    expect(resolved.protectedPatterns).toContain("/Others-Training");
    expect(resolved.protectedPatterns).toContain("custom-infra-*");
    expect(resolved.sharedCacheEnvOverrides.TORCH_HOME).toBe("/mnt/storage/datasets/torch_cache");
  });

  it("gives cluster-level config precedence over global config", () => {
    const globalCfg = validateObject(GpuGovernanceConfigSchema, {
      enabled: true,
      clusterId: "hpc01",
      nodes: ["gpu01"],
      sharedCacheEnvOverrides: { HF_HOME: "/mnt/storage/hf" },
    });
    const clusterCfg = validateObject(GpuGovernanceConfigSchema, {
      enabled: false,
      sharedCacheEnvOverrides: { TORCH_HOME: "/mnt/storage/torch" },
    });
    expect(globalCfg).not.toBeInstanceOf(Error);
    expect(clusterCfg).not.toBeInstanceOf(Error);
    if (globalCfg instanceof Error || clusterCfg instanceof Error) { return; }

    const resolved = resolveGpuGovernanceConfig(globalCfg, clusterCfg);
    expect(resolved.enabled).toBe(false);
    expect(resolved.clusterId).toBe("hpc01");
    expect(resolved.sharedCacheEnvOverrides).toEqual({
      HF_HOME: "/mnt/storage/hf",
      TORCH_HOME: "/mnt/storage/torch",
    });
  });

  it("normalizes string and object node configs", () => {
    expect(normalizeGpuNodeConfig("node1.lab:2222")).toEqual({
      name: "node1.lab",
      host: "node1.lab:2222",
      sshUser: "root",
      partition: "gpu",
      costWeight: 1,
    });
  });
});

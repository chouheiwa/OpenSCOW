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

import {
  buildApptainerExample,
  buildShellEnvSnippet,
  buildSlurmEnvSnippet,
  formatBytesAsGb,
  formatStorageBytes,
} from "src/pageComponents/storage/utils";
import type {
  PublicPoolStatus,
  ScratchPolicyStatus,
  SharedCacheStatus,
} from "src/pages/api/storage/getSharedStorageInfo";

const sampleCaches: SharedCacheStatus[] = [
  {
    name: "HuggingFace",
    path: "/mnt/storage/datasets/hf_cache",
    envVar: "HF_HOME",
    description: "",
    quotaFree: true,
    linkMode: "",
    extraEnvVars: {},
    exists: true,
    itemCount: 10,
  },
  {
    name: "uv",
    path: "/mnt/storage/datasets/uv_cache",
    envVar: "UV_CACHE_DIR",
    description: "",
    quotaFree: true,
    linkMode: "hardlink",
    extraEnvVars: {},
    exists: true,
    itemCount: 5,
  },
  {
    name: "Conda",
    path: "/mnt/storage/datasets/conda_pkgs",
    envVar: "CONDA_PKGS_DIRS",
    description: "",
    quotaFree: true,
    linkMode: "hardlink",
    extraEnvVars: {},
    exists: true,
    itemCount: 20,
  },
];

const sampleScratch: ScratchPolicyStatus = {
  path: "/data/scratch",
  retentionDays: 7,
  description: "auto clean",
  exists: true,
  available: true,
  totalBytes: 1024 ** 4,
  usedBytes: 100 * 1024 ** 3,
  availableBytes: 924 * 1024 ** 3,
  usagePercent: 10,
};

describe("storage page utils", () => {
  it("formats storage bytes and GB cleanly", () => {
    expect(formatStorageBytes(0)).toBe("0 B");
    expect(formatStorageBytes(512)).toBe("512 B");
    expect(formatStorageBytes(1024 ** 3)).toBe("1.00 GB");
    expect(formatBytesAsGb(50 * 1024 ** 3)).toBe("50.00 GB");
    expect(formatBytesAsGb(2 * 1024 ** 4)).toBe("2.00 TB");
  });

  it("generates Shell and Slurm env snippets with UV_LINK_MODE and scratch vars", () => {
    const shell = buildShellEnvSnippet(sampleCaches, sampleScratch);
    expect(shell).toContain("export HF_HOME=\"/mnt/storage/datasets/hf_cache\"");
    expect(shell).toContain("export UV_CACHE_DIR=\"/mnt/storage/datasets/uv_cache\"");
    expect(shell).toContain("export UV_LINK_MODE=\"hardlink\"");
    expect(shell).toContain("export CONDA_PKGS_DIRS=\"/mnt/storage/datasets/conda_pkgs\"");
    expect(shell).toContain("export CONDA_ENVS_DIRS=\"$HOME/.conda/envs\"");
    expect(shell).toContain("export TMPDIR=\"$LAB_SCRATCH_DIR/tmp\"");
    expect(shell).toContain("export TRITON_CACHE_DIR=\"$LAB_SCRATCH_DIR/triton\"");
    expect(shell).toContain("export TORCHINDUCTOR_CACHE_DIR=\"$LAB_SCRATCH_DIR/torchinductor\"");
    expect(shell).toContain("export APPTAINER_CACHEDIR=\"$LAB_SCRATCH_DIR/apptainer\"");

    const slurm = buildSlurmEnvSnippet(sampleCaches, sampleScratch);
    expect(slurm).toContain("#!/bin/bash");
    expect(slurm).toContain("#SBATCH --gres=gpu:1");
    expect(slurm).toContain("export HF_HOME=");
  });

  it("builds Apptainer example from configured container pool", () => {
    const pools: PublicPoolStatus[] = [
      {
        name: "Containers",
        path: "/mnt/storage/datasets/containers",
        description: "",
        usageHint: "",
        category: "container",
        exists: true,
        itemCount: 2,
        sampleItems: ["README.txt", "pytorch-2.4-cu124.sif"],
      },
    ];
    const cmd = buildApptainerExample(pools, sampleScratch);
    expect(cmd).toContain("/mnt/storage/datasets/containers/pytorch-2.4-cu124.sif");
    expect(cmd).toContain("APPTAINER_CACHEDIR=\"/data/scratch/$USER/apptainer\"");
  });
});

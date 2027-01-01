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

import { JsonFetchResultPromiseLike } from "@ddadaal/next-typed-api-routes-runtime/lib/client";
import { ClusterActivationStatus } from "@scow/config/build/type";
import type { RunningJob } from "@scow/protos/build/common/job";
import { JobInfo } from "@scow/protos/build/portal/job";
import { type api } from "src/apis/api";
import { TimeUnit } from "src/models/job";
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

export const job: JobInfo = {
  jobId: 123,
  account: "123",
  name: "123",
  partition: "123",
  qos: "123",
  state: "PENDING",
  timeLimit: "NOT_SET",
  workingDirectory: "/home/ddadaal/Code",
  elapsed: "00:00:00",
  reason: "None",
  submitTime: "2022-07-07T09:21:42",
  startTime: "2022-07-07T09:21:42",
  endTime: "2022-07-07T09:21:52",
};

export const mockApi: MockApi<typeof api> = {
  getQuickEntries: async () => ({
    quickEntries: [
      {
        id: "submitJob",
        name: "submitJob",
        entry: {
          $case: "pageLink",
          pageLink: {
            path: "/jobs/submit",
            icon: "PlusCircleOutlined",
          },
        },
      },
      {
        id: "runningJob",
        name: "runningJobs",
        entry: {
          $case: "pageLink",
          pageLink: {
            path: "/jobs/runningJobs",
            icon: "BookOutlined",
          },
        },
      },
      {
        id: "allJobs",
        name: "allJobs",
        entry: {
          $case: "pageLink",
          pageLink: {
            path: "/jobs/allJobs",
            icon: "BookOutlined",
          },
        },
      },
    ],
  }),
  saveQuickEntries: null,
  getClusterInfo: null,
  getClusterRunningInfo: null,
  listAvailableTransferClusters: null,

  checkAppConnectivity: async () => ({
    ok: Math.random() < 0.5,
  }),

  getAllJobs: async () => ({ results: [job]}),

  listAvailableApps: async () => ({
    apps: [
      { id: "vscode", name: "VSCode", logoPath: "/apps/VSCode.svg" },
      { id: "emacs", name: "Emacs" },
      { id: "jupyter", name: "jupyter" },
    ],
  }),

  listFile: null,

  copyFileItem: null,
  createFile: null,
  deleteDir: null,
  deleteFile: null,
  getHomeDirectory: null,
  mkdir: null,
  moveFileItem: null,

  downloadFile: null,
  uploadFile: null,
  fileExist: null,
  getFileType: null,

  createAppSession: async () => ({ jobId: 123, sessionId: "is" }),

  cancelJob: async () => null,

  listAvailableWms: async () => ({
    wms: [{ name: "cinnamon", wm: "Cinnamon" }, { name: "gnome", wm: "GNOME" }],
  }),

  getAppSessions: async () => ({
    sessions: [
      {
        jobId: 100, sessionId: "123", appId: "vscode", appName: "vscode", state: "PENDING", reason: "resource",
        submitTime: new Date().toISOString(), host: "192.168.88.100", port: 1000, dataPath: "/test",
        timeLimit: "01:00:00", runningTime: "",
      },
      {
        jobId: 101, sessionId: "124", appId: "vscode", appName: "vscode", state: "RUNNING",
        submitTime: new Date().toISOString(), dataPath: "/test",
        timeLimit: "1-01:00:00", runningTime: "01:50",
      },
      {
        jobId: 102, sessionId: "125", appId: "vscode", appName: "vscode", state: "RUNNING",
        submitTime: new Date().toISOString(), host: "192.168.88.100", port: 10000, dataPath: "/test",
        timeLimit: "INVALID", runningTime: "01:55",
      },
    ],
  }),

  getAppMetadata: async () => ({
    appName: "test",
    appCustomFormAttributes: [
      {
        type: "NUMBER", label: "版本", name: "version", required: false,
        placeholder: "选择版本", defaultValue: 123, select: [],
      },
      {
        type: "TEXT", label: "文字", name: "text", required: false,
        placeholder: "提示信息", defaultValue: 555, select: [],
      },
      {
        type: "TEXT", label: "其他sbatch参数", name: "sbatchOptions",
        required: true, placeholder: "比如：--gpus gres:2 --time 10", select: [],
      },
      {
        type: "SELECT", label: "选项", name: "option", required: false,
        placeholder: "提示信息", defaultValue: "version2", select: [
          { label: "版本1", value: "version1" },
          { label: "版本2", value: "version2" },
        ],
      },
    ],
  }),

  connectToApp: async ({ body: { sessionId } }) => sessionId === "124"
    ? {
      host: "127.0.0.1", port: 3000, password: "123", type: "web",
      connect: {
        method: "POST",
        path: "/test",
        query: { test: "!23" },
        formData: { test: "123" },
      },
      proxyType: "relative",
      customFormData: { USERNAME: "bob" },
    }
    : {
      host: "127.0.0.1", port: 3000, password: "123", type: "vnc",
    },


  getJobTemplate: async () => ({
    template: {
      account: "123",
      command: "123",
      coreCount: 2,
      jobName: "123",
      maxTime: 123,
      nodeCount: 4,
      partition: "low",
      qos: "low",
      output: "job.%j.out",
      errorOutput: "job.%j.err",
      workingDirectory: "/nfs/jobs/123",
      maxTimeUnit: TimeUnit.MINUTES,
    },
  }),

  listJobTemplates: async () => ({
    results: [{
      id: "123-sample-apple",
      comment: "1234",
      submitTime: new Date().toString(),
      jobName: "sample-apple",
    }],
  }),

  deleteJobTemplate: async () => null,

  renameJobTemplate: async () => null,

  getAccounts: async () => ({ accounts: ["hpc01", "hpc02"]}),

  launchDesktop: async () => ({ host: "login01", password: "123", port: 1234 }),

  listDesktops: async () => ({
    userDesktops: [{
      host: "login01",
      desktops: [
        { displayId: 1, desktopName: "111", wm: "", createTime: "" },
        { displayId: 222, desktopName: "222", wm: "", createTime: "" },
        { displayId: 1, desktopName: "333", wm: "", createTime: "" },
      ],
    }],
  }),

  createDesktop: async () => (
    {
      host: "login01",
      password: "123",
      port: 1234,
    }),

  killDesktop: async () => null,

  logout: async () => null,

  authCallback: async () => undefined as never,

  changePassword: async () => null,

  checkPassword: null,

  validateToken: null,

  getRunningJobs: async () => ({ results: [runningJob]}),

  submitJob: async () => ({ jobId: 10 }),

  submitFileAsJob: async () => ({ jobId: 10 }),

  getAppLastSubmission: async () => ({
    lastSubmissionInfo: {
      userId: "test123",
      cluster: "hpc01",
      appId: "vscode",
      appName: "VSCode",
      account: "a_aaaaaa",
      partition: "compute",
      qos: "high",
      nodeCount: 1,
      coreCount: 2,
      maxTime: 10,
      submitTime: "2021-12-22T16:16:02",
      customAttributes: { selectVersion: "code-server/4.9.0", sbatchOptions: "--time 10" },
    },
  }),

  startFileTransfer: null,
  queryFileTransferProgress: null,
  terminateFileTransfer: null,
  checkTransferKey: null,

  getAvailablePartitionsForCluster: async () => ({ partitions: []}),
  getClusterConfigFiles: async () => ({
    clusterConfigs: {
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
    },
  }),

  mergeFileChunks: null,
  initMultipartUpload: async () => ({
    tempFileDir: "home/user/scow/tempDir",
    chunkSizeByte: 5 * 1024 * 1024,
    filesInfo: [],
  }),
  getClustersRuntimeInfo: async () => ({
    results: [{
      clusterId: "hpc01",
      activationStatus: ClusterActivationStatus.ACTIVATED,
      operatorId: undefined,
      operatorName: undefined,
      comment: "",
    }],
  }),
  getClusterNodesInfo: async () => ({
    nodeInfo: [{
      gpuCount: 1,
      state: 1,
      partitions: ["linux","compute"],
      cpuCoreCount: 1,
      idleGpuCount: 1,
      nodeName: "h1",
      allocCpuCoreCount: 1,
      idleCpuCoreCount: 1,
      totalMemMb: 0.23,
      allocMemMb: 0.32,
      idleMemMb: 0.5,
      allocGpuCount: 0.5,
    }],
  }),
  getSharedStorageInfo: async () => ({
    enabled: true,
    quotaAvailable: true,
    userQuotas: [
      {
        filesystem: "/dev/sdb1",
        usedBytes: 86 * 1024 ** 3,
        softLimitBytes: 100 * 1024 ** 3,
        hardLimitBytes: 120 * 1024 ** 3,
        gracePeriod: "",
        inodesUsed: 42310,
        inodesSoftLimit: 500000,
        inodesHardLimit: 600000,
        inodesGracePeriod: "",
        overSoftLimit: false,
      },
    ],
    mountPoints: [
      {
        name: "共享数据盘",
        path: "/mnt/storage",
        description: "实验组共享缓存、公共模型与用户主目录所在文件系统",
        available: true,
        filesystem: "/dev/sdb1",
        totalBytes: 16 * 1024 ** 4,
        usedBytes: 6.4 * 1024 ** 4,
        availableBytes: 9.6 * 1024 ** 4,
        usagePercent: 40,
      },
      {
        name: "系统盘",
        path: "/",
        description: "登录节点本地根分区",
        available: true,
        filesystem: "/dev/nvme0n1p2",
        totalBytes: 1024 ** 4,
        usedBytes: 320 * 1024 ** 3,
        availableBytes: 704 * 1024 ** 3,
        usagePercent: 31.3,
      },
    ],
    sharedCaches: [
      {
        name: "HuggingFace 缓存",
        path: "/mnt/storage/datasets/hf_cache",
        envVar: "HF_HOME",
        description: "HuggingFace 模型权重与数据集缓存，定期归属 labcache，免计个人配额",
        quotaFree: true,
        linkMode: "",
        extraEnvVars: {} as Record<string, string>,
        exists: true,
        itemCount: 18,
      },
      {
        name: "ModelScope 缓存",
        path: "/mnt/storage/datasets/modelscope_cache",
        envVar: "MODELSCOPE_CACHE",
        description: "魔搭社区模型与数据集缓存",
        quotaFree: true,
        linkMode: "",
        extraEnvVars: {} as Record<string, string>,
        exists: true,
        itemCount: 9,
      },
      {
        name: "uv 包缓存",
        path: "/mnt/storage/datasets/uv_cache",
        envVar: "UV_CACHE_DIR",
        description: "Python uv 共享包缓存，同文件系统硬链接复用",
        quotaFree: true,
        linkMode: "hardlink",
        extraEnvVars: { UV_LINK_MODE: "hardlink" } as Record<string, string>,
        exists: true,
        itemCount: 12,
      },
      {
        name: "Conda 包缓存",
        path: "/mnt/storage/datasets/conda_pkgs",
        envVar: "CONDA_PKGS_DIRS",
        description: "Conda 共享包缓存，配合 /mnt/storage/home/$USER/.conda/envs 实现硬链接去重",
        quotaFree: true,
        linkMode: "hardlink",
        extraEnvVars: {} as Record<string, string>,
        exists: true,
        itemCount: 45,
      },
      {
        name: "pip 缓存",
        path: "/mnt/storage/datasets/pip_cache",
        envVar: "PIP_CACHE_DIR",
        description: "pip wheel 共享下载缓存",
        quotaFree: true,
        linkMode: "",
        extraEnvVars: {} as Record<string, string>,
        exists: true,
        itemCount: 4,
      },
    ],
    publicPools: [
      {
        name: "公共基础模型库",
        path: "/mnt/storage/datasets/models",
        description: "实验室维护的只读开源大模型权重目录",
        usageHint: "直接指定本地路径加载，避免重复下载",
        category: "model",
        exists: true,
        itemCount: 5,
        sampleItems: ["Qwen2.5-7B-Instruct", "Qwen2.5-72B-Instruct", "Llama-3.1-8B-Instruct"],
      },
      {
        name: "公共数据集池",
        path: "/mnt/storage/datasets/public_data",
        description: "只读公共基准数据集",
        usageHint: "只读挂载使用，切勿复制到家目录",
        category: "dataset",
        exists: true,
        itemCount: 4,
        sampleItems: ["ImageNet-1K", "COCO2017", "OpenWebText"],
      },
      {
        name: "Apptainer 容器镜像池",
        path: "/mnt/storage/datasets/containers",
        description: "预构建的 CUDA / PyTorch / vLLM .sif 容器镜像",
        usageHint: "apptainer exec --nv /mnt/storage/datasets/containers/<image>.sif python train.py",
        category: "container",
        exists: true,
        itemCount: 3,
        sampleItems: ["pytorch-2.4-cu124.sif", "vllm-0.6-cu124.sif"],
      },
    ],
    scratch: {
      path: "/data/scratch",
      retentionDays: 7,
      description: "高速本地临时目录，存放 TMPDIR / Triton / TorchInductor / Apptainer 临时缓存",
      exists: true,
      available: true,
      totalBytes: 2 * 1024 ** 4,
      usedBytes: 420 * 1024 ** 3,
      availableBytes: 1.58 * 1024 ** 4,
      usagePercent: 21,
    },
  }),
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
      queuedLeases: 0,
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
            processes: [],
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
            processes: [],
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
            processes: [],
          },
        ],
        hardwareFaults: [],
        protectedServices: [],
      },
    ],
    storageGuidance: {
      quotaChecked: true,
      username: "alice",
      usedGb: 86,
      softGb: 100,
      hardGb: 120,
      status: "ok",
      nearOrOverQuota: true,
      warningMessage: "Personal storage is above 80% of soft limit. Use shared caches below.",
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
        ramDiskQuotaScore: 20,
        costBalanceScore: 11.5,
        totalScore: 88.5,
      },
      envVars: {
        CUDA_VISIBLE_DEVICES: "0",
        OMP_NUM_THREADS: "4",
        MKL_NUM_THREADS: "4",
        HF_HOME: "/mnt/storage/datasets/hf_cache",
        TORCH_HOME: "/mnt/storage/datasets/torch_cache",
      },
      launchSnippet: "#!/usr/bin/env bash\n#SBATCH --partition=gpu\n#SBATCH --nodelist=gpu-node-01\n"
        + "#SBATCH --gres=gpu:1\nexport HF_HOME=\"/mnt/storage/datasets/hf_cache\"\npython train.py",
      warnings: ["Avoid GPU index(es) [1,2,3] on gpu-node-01."],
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
        recommendation: "Notify owner to release idle session.",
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
      queuedLeases: 0,
    },
  }),
  listGpuLeases: async () => ({
    cluster: "hpc01",
    leases: [],
  }),
  requestGpuLease: async ({ body }) => ({
    lease: {
      leaseId: "lease-portal01",
      cluster: body.cluster || "hpc01",
      nodeName: body.nodeName,
      gpuIndices: body.gpuIndices,
      requesterUserId: "alice",
      requesterName: "Alice",
      accountName: "",
      purpose: body.purpose,
      workloadMode: body.workloadMode,
      status: "active",
      priority: 0,
      durationMinutes: body.durationMinutes ?? 240,
      yieldWilling: Boolean(body.yieldWilling),
      yieldFlagPath: body.yieldFlagPath || "",
      createdAt: new Date().toISOString(),
      activatedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 240 * 60_000).toISOString(),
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
      gpuIndices: [0],
      requesterUserId: "alice",
      requesterName: "Alice",
      accountName: "",
      purpose: "",
      workloadMode: "container",
      status: "released",
      priority: 0,
      durationMinutes: 240,
      yieldWilling: false,
      yieldFlagPath: "",
      createdAt: new Date().toISOString(),
      activatedAt: new Date().toISOString(),
      expiresAt: new Date().toISOString(),
      releasedAt: new Date().toISOString(),
      releaseResidueChecked: true,
      releaseOverrideBy: "",
      releaseOverrideReason: "",
      queuePosition: 0,
    },
    remainingProcesses: [],
    message: "Released cleanly with 0 remaining compute PIDs.",
    promotedLeaseIds: [],
  }),
  cancelGpuLease: async ({ body }) => ({
    lease: {
      leaseId: body.leaseId,
      cluster: "hpc01",
      nodeName: "gpu-node-01",
      gpuIndices: [0],
      requesterUserId: "alice",
      requesterName: "Alice",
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
};




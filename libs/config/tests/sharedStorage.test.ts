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
import { ClusterConfigSchema } from "src/cluster";
import { PortalConfigSchema } from "src/portal";
import {
  isSharedStorageEnabled,
  normalizeMountPoint,
  resolveSharedStorageConfig,
  SharedStorageConfigSchema,
} from "src/sharedStorage";

describe("SharedStorageConfigSchema", () => {
  it("keeps PortalConfigSchema backward compatible when sharedStorage is omitted", () => {
    const validated = validateObject(PortalConfigSchema, {
      loginDesktop: {
        enabled: true,
        wms: [{ name: "xfce", wm: "xfce" }],
        maxDesktops: 3,
        desktopsDir: "scow/desktops",
      },
    });

    expect(validated).not.toBeInstanceOf(Error);
    if (!(validated instanceof Error)) {
      expect(validated.sharedStorage).toBeUndefined();
      expect(isSharedStorageEnabled(validated.sharedStorage)).toBe(false);
    }
  });

  it("keeps ClusterConfigSchema backward compatible when sharedStorage is omitted", () => {
    const validated = validateObject(ClusterConfigSchema, {
      displayName: "Lab GPU",
      adapterUrl: "localhost:5000",
      loginNodes: ["login01"],
    });

    expect(validated).not.toBeInstanceOf(Error);
    if (!(validated instanceof Error)) {
      expect(validated.sharedStorage).toBeUndefined();
    }
  });

  it("validates a complete sharedStorage config and applies defaults", () => {
    const validated = validateObject(SharedStorageConfigSchema, {
      mountPoints: [
        "/mnt/storage",
        { path: "/", name: "系统盘", description: "系统与本地临时空间" },
      ],
      sharedCaches: [
        {
          name: "HuggingFace 缓存",
          path: "/mnt/storage/datasets/hf_cache",
          envVar: "HF_HOME",
          description: "HuggingFace 模型与数据集缓存",
        },
        {
          name: "uv 包缓存",
          path: "/mnt/storage/datasets/uv_cache",
          envVar: "UV_CACHE_DIR",
          quotaFree: true,
          linkMode: "hardlink",
          extraEnvVars: {
            UV_LINK_MODE: "hardlink",
          },
        },
      ],
      publicPools: [
        {
          name: "公共基础模型库",
          path: "/mnt/storage/datasets/models",
          description: "实验室预下载的只读开源模型权重",
          usageHint: "直接传入 --model /mnt/storage/datasets/models/Qwen2.5-7B-Instruct",
          category: "model",
        },
        {
          name: "Apptainer 容器镜像池",
          path: "/mnt/storage/datasets/containers",
          category: "container",
        },
      ],
      scratch: {
        path: "/data/scratch",
        retentionDays: 7,
        description: "高速本地临时目录，超过 7 天自动清理",
      },
    });

    expect(validated).not.toBeInstanceOf(Error);
    if (!(validated instanceof Error)) {
      expect(validated.enabled).toBe(true);
      expect(validated.sharedCaches[0].quotaFree).toBe(true);
      expect(validated.sharedCaches[1].linkMode).toBe("hardlink");
      expect(validated.sharedCaches[1].extraEnvVars?.UV_LINK_MODE).toBe("hardlink");
      expect(validated.scratch?.retentionDays).toBe(7);
      expect(isSharedStorageEnabled(validated)).toBe(true);

      expect(normalizeMountPoint(validated.mountPoints[0])).toEqual({
        name: "/mnt/storage",
        path: "/mnt/storage",
        description: "",
      });
      expect(normalizeMountPoint(validated.mountPoints[1])).toEqual({
        name: "系统盘",
        path: "/",
        description: "系统与本地临时空间",
      });
    }
  });

  it("rejects invalid sharedStorage configs", () => {
    const missingEnvVar = validateObject(SharedStorageConfigSchema, {
      sharedCaches: [
        {
          name: "HF",
          path: "/mnt/storage/datasets/hf_cache",
        },
      ],
    });
    expect(missingEnvVar).toBeInstanceOf(Error);

    const invalidRetentionDays = validateObject(SharedStorageConfigSchema, {
      scratch: {
        path: "/data/scratch",
        retentionDays: 0,
      },
    });
    expect(invalidRetentionDays).toBeInstanceOf(Error);

    const invalidCategory = validateObject(SharedStorageConfigSchema, {
      publicPools: [
        {
          name: "Bad",
          path: "/mnt/storage/datasets/bad",
          category: "invalid-cat",
        },
      ],
    });
    expect(invalidCategory).toBeInstanceOf(Error);
  });

  it("resolves cluster override and opt-out properly", () => {
    const portalCfg: SharedStorageConfigSchema = {
      enabled: true,
      mountPoints: ["/mnt/storage"],
      sharedCaches: [],
      publicPools: [],
    };
    const clusterOverride: SharedStorageConfigSchema = {
      enabled: true,
      mountPoints: ["/gpfs/storage"],
      sharedCaches: [],
      publicPools: [],
    };
    const clusterDisabled: SharedStorageConfigSchema = {
      enabled: false,
      mountPoints: ["/mnt/storage"],
      sharedCaches: [],
      publicPools: [],
    };
    const emptyCfg: SharedStorageConfigSchema = {
      enabled: true,
      mountPoints: [],
      sharedCaches: [],
      publicPools: [],
    };

    expect(isSharedStorageEnabled(emptyCfg)).toBe(false);
    expect(resolveSharedStorageConfig(portalCfg, undefined)).toEqual(portalCfg);
    expect(resolveSharedStorageConfig(portalCfg, clusterOverride)).toEqual(clusterOverride);
    expect(resolveSharedStorageConfig(portalCfg, clusterDisabled)).toBeUndefined();
    expect(resolveSharedStorageConfig(undefined, undefined)).toBeUndefined();
  });
});

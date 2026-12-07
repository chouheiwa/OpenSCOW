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
import { resolveSharedStorageConfig } from "@scow/config/build/sharedStorage";
import { StorageServiceServer, StorageServiceService } from "@scow/protos/build/portal/storage";
import { configClusters } from "src/config/clusters";
import { portalConfig } from "src/config/portal";
import { checkActivatedClusters } from "src/utils/clusters";
import { clusterNotFound } from "src/utils/errors";
import { getClusterLoginNode, sshConnect } from "src/utils/ssh";
import { querySharedStorageOverSsh } from "src/utils/storage";

export const storageServiceServer = plugin((server) => {
  server.addService<StorageServiceServer>(StorageServiceService, {
    getSharedStorageInfo: async ({ request, logger }) => {
      const { userId, cluster } = request;
      await checkActivatedClusters({ clusterIds: cluster });

      const clusterConfig = configClusters[cluster];
      const host = getClusterLoginNode(cluster);
      if (!clusterConfig || !host) {
        throw clusterNotFound(cluster);
      }

      const effectiveConfig = resolveSharedStorageConfig(
        portalConfig.sharedStorage,
        clusterConfig.sharedStorage,
      );

      if (!effectiveConfig) {
        return [{
          enabled: false,
          quotaAvailable: false,
          userQuotas: [],
          mountPoints: [],
          sharedCaches: [],
          publicPools: [],
        }];
      }

      const info = await sshConnect(host, userId, logger, async (ssh) => {
        return await querySharedStorageOverSsh(ssh, userId, effectiveConfig, logger);
      });

      return [info];
    },
  });
});

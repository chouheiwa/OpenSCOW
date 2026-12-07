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

import { Space, Spin, Typography } from "antd";
import { NextPage } from "next";
import { useCallback, useState } from "react";
import { useAsync } from "react-async";
import { useStore } from "simstate";
import { api } from "src/apis";
import { requireAuth } from "src/auth/requireAuth";
import { SingleClusterSelector } from "src/components/ClusterSelector";
import { PageTitle } from "src/components/PageTitle";
import { useI18nTranslateToString } from "src/i18n";
import { SharedStorageContent } from "src/pageComponents/storage/SharedStorageContent";
import { ClusterInfoStore } from "src/stores/ClusterInfoStore";
import { Cluster } from "src/utils/cluster";
import { Head } from "src/utils/head";

export const SharedStoragePage: NextPage = requireAuth(() => true)(() => {
  const t = useI18nTranslateToString();
  const { currentClusters, defaultCluster } = useStore(ClusterInfoStore);

  const [selectedCluster, setSelectedCluster] = useState<Cluster | undefined>(
    defaultCluster ?? currentClusters[0],
  );

  const clusterId = selectedCluster?.id;

  const promiseFn = useCallback(async () => {
    if (!clusterId) {
      return undefined;
    }
    return await api.getSharedStorageInfo({ query: { cluster: clusterId } });
  }, [clusterId]);

  const { data, isLoading, reload } = useAsync({ promiseFn });

  return (
    <div>
      <Head title={t("pages.storage.title")} />
      <PageTitle
        titleText={t("pages.storage.title")}
        isLoading={isLoading}
        reload={clusterId ? reload : undefined}
      >
        {currentClusters.length > 0 ? (
          <Space>
            <Typography.Text>{t("pages.storage.clusterLabel")}:</Typography.Text>
            <SingleClusterSelector
              value={selectedCluster}
              onChange={(c) => setSelectedCluster(c)}
            />
          </Space>
        ) : null}
      </PageTitle>

      <Typography.Paragraph type="secondary" style={{ marginBottom: 16 }}>
        {t("pages.storage.subtitle")}
      </Typography.Paragraph>

      <Spin spinning={isLoading}>
        {data ? (
          <SharedStorageContent data={data} />
        ) : !clusterId ? (
          <Typography.Text type="secondary">{t("pages.common.noAvailableClusters")}</Typography.Text>
        ) : (
          <div style={{ minHeight: 200 }} />
        )}
      </Spin>
    </div>
  );
});

export default SharedStoragePage;

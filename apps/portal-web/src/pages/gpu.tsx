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
import { GpuGovernanceDashboard } from "src/pageComponents/gpu/GpuGovernanceDashboard";
import { ClusterInfoStore } from "src/stores/ClusterInfoStore";
import { UserStore } from "src/stores/UserStore";
import { Cluster } from "src/utils/cluster";
import { Head } from "src/utils/head";

export const GpuGovernancePage: NextPage = requireAuth(() => true)(() => {
  const t = useI18nTranslateToString();
  const { currentClusters, defaultCluster } = useStore(ClusterInfoStore);
  const userStore = useStore(UserStore);

  const [selectedCluster, setSelectedCluster] = useState<Cluster | undefined>(
    defaultCluster ?? currentClusters[0],
  );
  const clusterId = selectedCluster?.id;

  const promiseFn = useCallback(async () => {
    if (!clusterId) {
      return undefined;
    }
    return await api.getGpuStatus({ query: { cluster: clusterId } });
  }, [clusterId]);

  const { data, isLoading, reload } = useAsync({ promiseFn });

  return (
    <div>
      <Head title={t("pages.gpu.title")} />
      <PageTitle
        titleText={t("pages.gpu.title")}
        isLoading={isLoading}
        reload={clusterId ? reload : undefined}
      >
        {currentClusters.length > 0 ? (
          <Space>
            <Typography.Text>{t("pages.gpu.clusterLabel")}:</Typography.Text>
            <SingleClusterSelector
              value={selectedCluster}
              onChange={(c) => setSelectedCluster(c)}
            />
          </Space>
        ) : null}
      </PageTitle>

      <Typography.Paragraph type="secondary" style={{ marginBottom: 16 }}>
        {t("pages.gpu.subtitle")}
      </Typography.Paragraph>

      <Spin spinning={isLoading}>
        {data && clusterId ? (
          <GpuGovernanceDashboard
            clusterId={clusterId}
            telemetry={data}
            currentUserId={userStore.user?.identityId ?? ""}
            onRefresh={reload}
          />
        ) : !clusterId ? (
          <Typography.Text type="secondary">{t("pages.common.noAvailableClusters")}</Typography.Text>
        ) : (
          <div style={{ minHeight: 200 }} />
        )}
      </Spin>
    </div>
  );
});

export default GpuGovernancePage;

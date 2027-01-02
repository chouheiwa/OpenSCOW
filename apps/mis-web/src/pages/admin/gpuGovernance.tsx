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

import { RefreshLink, useRefreshToken } from "@scow/lib-web/build/utils/refreshToken";
import { Result } from "antd";
import { NextPage } from "next";
import { requireAuth } from "src/auth/requireAuth";
import { PageTitle } from "src/components/PageTitle";
import { useI18n, useI18nTranslateToString } from "src/i18n";
import { PlatformRole, TenantRole } from "src/models/User";
import { GpuGovernanceManagement } from "src/pageComponents/admin/GpuGovernanceManagement";
import { publicConfig } from "src/utils/config";
import { Head } from "src/utils/head";

export const GpuGovernanceAdminPage: NextPage = requireAuth((u) =>
  u.platformRoles.includes(PlatformRole.PLATFORM_ADMIN) ||
  u.tenantRoles.includes(TenantRole.TENANT_ADMIN),
)(() => {
  const t = useI18nTranslateToString();
  const languageId = useI18n().currentLanguage.id;
  const [refreshToken, update] = useRefreshToken();

  const enabled = Boolean(publicConfig.GPU_GOVERNANCE?.enabled);
  const title = t("layouts.route.platformManagement.gpuGovernance");

  return (
    <div>
      <Head title={title} />
      <PageTitle titleText={title}>
        {enabled && <RefreshLink refresh={update} languageId={languageId} />}
      </PageTitle>
      {enabled ? (
        <GpuGovernanceManagement refreshToken={refreshToken} />
      ) : (
        <Result
          status="info"
          title={title}
          subTitle="Set gpuGovernance.enabled: true in mis.yaml and restart MIS to enable Hybrid GPU Governance."
        />
      )}
    </div>
  );
});

export default GpuGovernanceAdminPage;

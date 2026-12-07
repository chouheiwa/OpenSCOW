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
import { prefix, useI18n, useI18nTranslateToString } from "src/i18n";
import { PlatformRole, TenantRole } from "src/models/User";
import { StorageQuotaManagement } from "src/pageComponents/admin/StorageQuotaManagement";
import { publicConfig } from "src/utils/config";
import { Head } from "src/utils/head";

const p = prefix("page.admin.resourceManagement.storageQuota.");

export const StorageQuotaPage: NextPage = requireAuth((u) =>
  u.platformRoles.includes(PlatformRole.PLATFORM_ADMIN) ||
  u.tenantRoles.includes(TenantRole.TENANT_ADMIN),
)(() => {
  const t = useI18nTranslateToString();
  const languageId = useI18n().currentLanguage.id;
  const [refreshToken, update] = useRefreshToken();

  const enabled = Boolean(publicConfig.STORAGE_QUOTA?.enabled);

  return (
    <div>
      <Head title={t(p("title"))} />
      <PageTitle titleText={t(p("title"))}>
        {enabled && <RefreshLink refresh={update} languageId={languageId} />}
      </PageTitle>
      {enabled ? (
        <StorageQuotaManagement refreshToken={refreshToken} />
      ) : (
        <Result
          status="info"
          title={t(p("disabledTitle"))}
          subTitle={t(p("disabledSubTitle"))}
        />
      )}
    </div>
  );
});

export default StorageQuotaPage;

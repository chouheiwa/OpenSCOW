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
  CheckCircleOutlined,
  ClockCircleOutlined,
  CodeOutlined,
  ContainerOutlined,
  CopyOutlined,
  DatabaseOutlined,
  ExclamationCircleOutlined,
  FolderOpenOutlined,
  HddOutlined,
  SafetyCertificateOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Descriptions,
  Empty,
  Progress,
  Row,
  Space,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import React, { useMemo } from "react";
import { Section } from "src/components/Section";
import { useI18nTranslateToString } from "src/i18n";
import {
  buildApptainerExample,
  buildCacheExportLines,
  buildShellEnvSnippet,
  buildSlurmEnvSnippet,
  copyTextToClipboard,
  formatBytesAsGb,
  formatStorageBytes,
} from "src/pageComponents/storage/utils";
import type {
  DiskQuotaInfo,
  MountPointUsage,
  PublicPoolStatus,
  SharedCacheStatus,
  SharedStorageInfo,
} from "src/pages/api/storage/getSharedStorageInfo";
import { styled } from "styled-components";

const PageSection = styled(Section)`
  margin-top: 24px;
`;

const CodeBlock = styled.pre`
  margin: 0;
  padding: 12px 14px;
  border-radius: 6px;
  background: rgba(127, 127, 127, 0.08);
  border: 1px solid rgba(127, 127, 127, 0.2);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
  font-size: 12.5px;
  line-height: 1.55;
  overflow-x: auto;
  white-space: pre;
`;

const PathText = styled(Typography.Text)`
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  word-break: break-all;
`;

const SampleTagsWrap = styled.div`
  margin-top: 8px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
`;

interface Props {
  data: SharedStorageInfo;
}

function getQuotaPercent(quota: DiskQuotaInfo): number {
  const limit = quota.softLimitBytes > 0 ? quota.softLimitBytes : quota.hardLimitBytes;
  if (limit <= 0) {
    return 0;
  }
  return Math.min(100, Math.round((quota.usedBytes / limit) * 1000) / 10);
}

function getProgressStrokeColor(percent: number, overLimit = false): string {
  if (overLimit || percent >= 95) {
    return "#ff4d4f";
  }
  if (percent >= 80) {
    return "#faad14";
  }
  return "#52c41a";
}

export const SharedStorageContent: React.FC<Props> = ({ data }) => {
  const t = useI18nTranslateToString();
  const { message } = App.useApp();

  const handleCopy = async (text: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      message.success(t("pages.storage.copiedMessage"));
    } else {
      message.error(t("pages.storage.copyFailedMessage"));
    }
  };

  const quotaWarningState = useMemo(() => {
    let anyOver = false;
    let anyNear = false;
    for (const q of data.userQuotas) {
      if (q.overSoftLimit) {
        anyOver = true;
      } else if (q.softLimitBytes > 0 && q.usedBytes / q.softLimitBytes >= 0.8) {
        anyNear = true;
      }
    }
    return { anyOver, anyNear };
  }, [data.userQuotas]);

  const shellSnippet = useMemo(
    () => buildShellEnvSnippet(data.sharedCaches, data.scratch),
    [data.sharedCaches, data.scratch],
  );

  const slurmSnippet = useMemo(
    () => buildSlurmEnvSnippet(data.sharedCaches, data.scratch),
    [data.sharedCaches, data.scratch],
  );

  const apptainerCmd = useMemo(
    () => buildApptainerExample(data.publicPools, data.scratch),
    [data.publicPools, data.scratch],
  );

  const getCategoryTag = (category: string) => {
    switch (category) {
      case "model":
        return <Tag color="blue">{t("pages.storage.categoryModel")}</Tag>;
      case "dataset":
        return <Tag color="purple">{t("pages.storage.categoryDataset")}</Tag>;
      case "container":
        return <Tag color="geekblue">{t("pages.storage.categoryContainer")}</Tag>;
      default:
        return <Tag>{t("pages.storage.categoryOther")}</Tag>;
    }
  };

  const renderQuotaSection = () => {
    if (!data.quotaAvailable) {
      return (
        <Alert
          type="info"
          showIcon
          message={t("pages.storage.quotaUnavailable")}
        />
      );
    }

    if (data.userQuotas.length === 0) {
      return (
        <Alert
          type="info"
          showIcon
          message={t("pages.storage.quotaNoLimit")}
        />
      );
    }

    return (
      <Space direction="vertical" size="middle" style={{ width: "100%" }}>
        {quotaWarningState.anyOver ? (
          <Alert
            type="error"
            showIcon
            icon={<ExclamationCircleOutlined />}
            message={t("pages.storage.quotaWarningOverTitle")}
            description={t("pages.storage.quotaWarningOverDesc")}
          />
        ) : quotaWarningState.anyNear ? (
          <Alert
            type="warning"
            showIcon
            icon={<WarningOutlined />}
            message={t("pages.storage.quotaWarningNearTitle")}
            description={t("pages.storage.quotaWarningNearDesc")}
          />
        ) : null}

        <Row gutter={[16, 16]}>
          {data.userQuotas.map((q) => {
            const pct = getQuotaPercent(q);
            const hasLimit = q.softLimitBytes > 0 || q.hardLimitBytes > 0;
            return (
              <Col xs={24} lg={data.userQuotas.length > 1 ? 12 : 24} key={q.filesystem}>
                <Card
                  size="small"
                  title={(
                    <Space>
                      <HddOutlined />
                      <span>{q.filesystem}</span>
                      {q.overSoftLimit ? (
                        <Tag color="error">{t("pages.storage.quotaWarningOverTitle")}</Tag>
                      ) : null}
                    </Space>
                  )}
                >
                  {hasLimit ? (
                    <Progress
                      percent={pct}
                      strokeColor={getProgressStrokeColor(pct, q.overSoftLimit)}
                      status={q.overSoftLimit ? "exception" : "normal"}
                    />
                  ) : null}
                  <Descriptions size="small" column={{ xs: 1, sm: 2, md: 3 }} style={{ marginTop: 12 }}>
                    <Descriptions.Item label={t("pages.storage.quotaUsed")}>
                      <strong>{formatBytesAsGb(q.usedBytes)}</strong>
                    </Descriptions.Item>
                    <Descriptions.Item label={t("pages.storage.quotaSoftHard")}>
                      {q.softLimitBytes > 0 ? formatBytesAsGb(q.softLimitBytes) : t("pages.storage.quotaUnlimited")}
                      {" / "}
                      {q.hardLimitBytes > 0 ? formatBytesAsGb(q.hardLimitBytes) : t("pages.storage.quotaUnlimited")}
                    </Descriptions.Item>
                    <Descriptions.Item label={t("pages.storage.quotaInodes")}>
                      {q.inodesUsed.toLocaleString()}
                      {q.inodesSoftLimit > 0 ? ` / ${q.inodesSoftLimit.toLocaleString()}` : ""}
                      {q.inodesHardLimit > 0 ? ` (${q.inodesHardLimit.toLocaleString()})` : ""}
                    </Descriptions.Item>
                    {q.gracePeriod ? (
                      <Descriptions.Item label={t("pages.storage.quotaGrace")}>
                        <Tag color="warning" icon={<ClockCircleOutlined />}>
                          {q.gracePeriod}
                        </Tag>
                      </Descriptions.Item>
                    ) : null}
                  </Descriptions>
                </Card>
              </Col>
            );
          })}
        </Row>
      </Space>
    );
  };

  const renderMountCard = (mp: MountPointUsage) => (
    <Col xs={24} md={12} xl={8} key={mp.path}>
      <Card
        size="small"
        title={(
          <Space>
            <DatabaseOutlined />
            <span>{mp.name}</span>
          </Space>
        )}
        extra={<PathText type="secondary">{mp.path}</PathText>}
      >
        {mp.description ? (
          <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
            {mp.description}
          </Typography.Paragraph>
        ) : null}
        {mp.available ? (
          <>
            <Progress
              percent={Math.round(mp.usagePercent * 10) / 10}
              strokeColor={getProgressStrokeColor(mp.usagePercent)}
            />
            <Space style={{ width: "100%", justifyContent: "space-between", marginTop: 6 }}>
              <Typography.Text type="secondary">
                {t("pages.storage.mountUsedOf", [
                  formatStorageBytes(mp.usedBytes),
                  formatStorageBytes(mp.totalBytes),
                ])}
              </Typography.Text>
              <Typography.Text strong>
                {t("pages.storage.mountAvailable", [formatStorageBytes(mp.availableBytes)])}
              </Typography.Text>
            </Space>
            {mp.filesystem ? (
              <Typography.Text type="secondary" style={{ fontSize: 12, display: "block", marginTop: 4 }}>
                {mp.filesystem}
              </Typography.Text>
            ) : null}
          </>
        ) : (
          <Typography.Text type="warning">{t("pages.storage.mountUnavailable")}</Typography.Text>
        )}
      </Card>
    </Col>
  );

  const renderSharedCacheCard = (cache: SharedCacheStatus) => {
    const exportSnippet = buildCacheExportLines(cache).join("\n");
    return (
      <Col xs={24} lg={12} key={`${cache.envVar}-${cache.path}`}>
        <Card
          size="small"
          title={(
            <Space wrap>
              <FolderOpenOutlined />
              <span>{cache.name}</span>
              <Tag color="cyan">{cache.envVar}</Tag>
              {cache.quotaFree ? (
                <Tag color="success" icon={<SafetyCertificateOutlined />}>
                  {t("pages.storage.quotaFreeTag")}
                </Tag>
              ) : null}
              {cache.linkMode ? (
                <Tag color="geekblue">
                  {t("pages.storage.linkModeTag", [cache.linkMode])}
                </Tag>
              ) : null}
            </Space>
          )}
          extra={cache.exists ? (
            <Tag color="green" icon={<CheckCircleOutlined />}>{t("pages.storage.statusReady")}</Tag>
          ) : (
            <Tag color="default">{t("pages.storage.statusMissing")}</Tag>
          )}
        >
          <Space direction="vertical" size="small" style={{ width: "100%" }}>
            <PathText code>{cache.path}</PathText>
            {cache.description ? (
              <Typography.Text type="secondary">{cache.description}</Typography.Text>
            ) : null}
            <Space wrap style={{ width: "100%", justifyContent: "space-between", marginTop: 4 }}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {cache.itemCount >= 0
                  ? t("pages.storage.itemCountText", [String(cache.itemCount)])
                  : t("pages.storage.itemCountUnknown")}
              </Typography.Text>
              <Space>
                <Button
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() => { void handleCopy(cache.path); }}
                >
                  {t("pages.storage.copyPath")}
                </Button>
                <Tooltip title={exportSnippet}>
                  <Button
                    size="small"
                    type="primary"
                    ghost
                    icon={<CodeOutlined />}
                    onClick={() => { void handleCopy(exportSnippet); }}
                  >
                    {t("pages.storage.copyExport")}
                  </Button>
                </Tooltip>
              </Space>
            </Space>
          </Space>
        </Card>
      </Col>
    );
  };

  const renderPublicPoolCard = (pool: PublicPoolStatus) => (
    <Col xs={24} lg={12} key={pool.path}>
      <Card
        size="small"
        title={(
          <Space wrap>
            <DatabaseOutlined />
            <span>{pool.name}</span>
            {getCategoryTag(pool.category)}
          </Space>
        )}
        extra={pool.exists ? (
          <Tag color="green" icon={<CheckCircleOutlined />}>{t("pages.storage.statusReady")}</Tag>
        ) : (
          <Tag color="default">{t("pages.storage.statusMissing")}</Tag>
        )}
      >
        <Space direction="vertical" size="small" style={{ width: "100%" }}>
          <Space wrap style={{ width: "100%", justifyContent: "space-between" }}>
            <PathText code>{pool.path}</PathText>
            <Button
              size="small"
              icon={<CopyOutlined />}
              onClick={() => { void handleCopy(pool.path); }}
            >
              {t("pages.storage.copyPath")}
            </Button>
          </Space>
          {pool.description ? (
            <Typography.Text type="secondary">{pool.description}</Typography.Text>
          ) : null}
          {pool.usageHint ? (
            <Typography.Text style={{ fontSize: 12.5 }}>
              {pool.usageHint}
            </Typography.Text>
          ) : null}
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {pool.itemCount >= 0
              ? t("pages.storage.itemCountText", [String(pool.itemCount)])
              : t("pages.storage.itemCountUnknown")}
          </Typography.Text>
          {pool.sampleItems.length > 0 ? (
            <div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {t("pages.storage.sampleItemsLabel")}
              </Typography.Text>
              <SampleTagsWrap>
                {pool.sampleItems.map((item) => (
                  <Tag key={item}>{item}</Tag>
                ))}
              </SampleTagsWrap>
            </div>
          ) : null}
        </Space>
      </Card>
    </Col>
  );

  if (!data.enabled) {
    return (
      <Card style={{ marginTop: 16 }}>
        <Empty
          description={(
            <Space direction="vertical" size={4}>
              <Typography.Text strong>{t("pages.storage.notConfiguredTitle")}</Typography.Text>
              <Typography.Text type="secondary">{t("pages.storage.notConfiguredDesc")}</Typography.Text>
            </Space>
          )}
        />
      </Card>
    );
  }

  return (
    <div>
      <PageSection title={t("pages.storage.quotaSection")}>
        {renderQuotaSection()}
      </PageSection>

      {data.mountPoints.length > 0 ? (
        <PageSection title={t("pages.storage.mountPointsSection")}>
          <Row gutter={[16, 16]}>
            {data.mountPoints.map(renderMountCard)}
          </Row>
        </PageSection>
      ) : null}

      {data.sharedCaches.length > 0 ? (
        <PageSection title={t("pages.storage.sharedCachesSection")}>
          <Alert
            type="success"
            showIcon
            icon={<SafetyCertificateOutlined />}
            message={t("pages.storage.sharedCachesTip")}
            style={{ marginBottom: 16 }}
          />
          <Row gutter={[16, 16]}>
            {data.sharedCaches.map(renderSharedCacheCard)}
          </Row>
        </PageSection>
      ) : null}

      {(data.sharedCaches.length > 0 || data.scratch) ? (
        <PageSection title={t("pages.storage.snippetSection")}>
          <Card size="small">
            <Tabs
              items={[
                {
                  key: "shell",
                  label: t("pages.storage.snippetShellTab"),
                  children: (
                    <Space direction="vertical" size="small" style={{ width: "100%" }}>
                      <div style={{ display: "flex", justifyContent: "flex-end" }}>
                        <Button
                          type="primary"
                          size="small"
                          icon={<CopyOutlined />}
                          onClick={() => { void handleCopy(shellSnippet); }}
                        >
                          {t("pages.storage.copySnippet")}
                        </Button>
                      </div>
                      <CodeBlock>{shellSnippet}</CodeBlock>
                    </Space>
                  ),
                },
                {
                  key: "slurm",
                  label: t("pages.storage.snippetSlurmTab"),
                  children: (
                    <Space direction="vertical" size="small" style={{ width: "100%" }}>
                      <div style={{ display: "flex", justifyContent: "flex-end" }}>
                        <Button
                          type="primary"
                          size="small"
                          icon={<CopyOutlined />}
                          onClick={() => { void handleCopy(slurmSnippet); }}
                        >
                          {t("pages.storage.copySnippet")}
                        </Button>
                      </div>
                      <CodeBlock>{slurmSnippet}</CodeBlock>
                    </Space>
                  ),
                },
              ]}
            />
          </Card>
        </PageSection>
      ) : null}

      {data.publicPools.length > 0 ? (
        <PageSection title={t("pages.storage.publicPoolsSection")}>
          <Alert
            type="info"
            showIcon
            message={t("pages.storage.publicPoolsTip")}
            style={{ marginBottom: 16 }}
          />
          <Row gutter={[16, 16]}>
            {data.publicPools.map(renderPublicPoolCard)}
          </Row>
        </PageSection>
      ) : null}

      <PageSection title={t("pages.storage.guideSection")}>
        <Row gutter={[16, 16]}>
          <Col xs={24} lg={12}>
            <Card
              size="small"
              title={(
                <Space>
                  <ContainerOutlined />
                  <span>{t("pages.storage.apptainerTitle")}</span>
                </Space>
              )}
              extra={(
                <Button
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() => { void handleCopy(apptainerCmd); }}
                >
                  {t("pages.storage.apptainerCopyCmd")}
                </Button>
              )}
            >
              <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
                {t("pages.storage.apptainerDesc")}
              </Typography.Paragraph>
              <CodeBlock>{apptainerCmd}</CodeBlock>
            </Card>
          </Col>

          <Col xs={24} lg={12}>
            <Card
              size="small"
              title={(
                <Space>
                  <ClockCircleOutlined />
                  <span>{t("pages.storage.scratchTitle")}</span>
                  {data.scratch ? (
                    <Tag color="warning">
                      {t("pages.storage.scratchRetention", [String(data.scratch.retentionDays)])}
                    </Tag>
                  ) : null}
                </Space>
              )}
              extra={data.scratch ? (
                <Button
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() => { void handleCopy(data.scratch!.path); }}
                >
                  {t("pages.storage.copyPath")}
                </Button>
              ) : null}
            >
              {data.scratch ? (
                <Space direction="vertical" size="middle" style={{ width: "100%" }}>
                  <Alert
                    type="warning"
                    showIcon
                    message={t("pages.storage.scratchWarning", [
                      data.scratch.path,
                      String(data.scratch.retentionDays),
                    ])}
                  />
                  {data.scratch.description ? (
                    <Typography.Text type="secondary">{data.scratch.description}</Typography.Text>
                  ) : null}
                  {data.scratch.available ? (
                    <div>
                      <Progress
                        percent={Math.round(data.scratch.usagePercent * 10) / 10}
                        strokeColor={getProgressStrokeColor(data.scratch.usagePercent)}
                      />
                      <Space style={{ width: "100%", justifyContent: "space-between", marginTop: 4 }}>
                        <Typography.Text type="secondary">
                          {t("pages.storage.mountUsedOf", [
                            formatStorageBytes(data.scratch.usedBytes),
                            formatStorageBytes(data.scratch.totalBytes),
                          ])}
                        </Typography.Text>
                        <Typography.Text strong>
                          {t("pages.storage.mountAvailable", [formatStorageBytes(data.scratch.availableBytes)])}
                        </Typography.Text>
                      </Space>
                    </div>
                  ) : null}
                </Space>
              ) : (
                <Alert
                  type="info"
                  showIcon
                  message={t("pages.storage.scratchDefaultHint")}
                />
              )}
            </Card>
          </Col>
        </Row>
      </PageSection>
    </div>
  );
};

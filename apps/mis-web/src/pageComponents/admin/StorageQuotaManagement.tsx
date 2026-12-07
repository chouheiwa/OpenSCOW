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

import { EditOutlined, HddOutlined, SearchOutlined, SyncOutlined } from "@ant-design/icons";
import {
  Alert, App, Button, Card, Col, Descriptions, Form, Input, InputNumber,
  Modal, Popconfirm, Progress, Row, Select, Space, Table, Tag, Tooltip, Typography,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useAsync } from "react-async";
import { useStore } from "simstate";
import { api } from "src/apis";
import { FilterFormContainer } from "src/components/FilterFormContainer";
import { prefix, useI18nTranslateToString } from "src/i18n";
import type { DiskUsageInfo, UserStorageQuotaInfo } from "src/pages/api/admin/storageQuota/list";
import { ClusterInfoStore } from "src/stores/ClusterInfoStore";
import { publicConfig } from "src/utils/config";

const p = prefix("page.admin.resourceManagement.storageQuota.");

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(idx >= 3 ? 2 : 0)} ${units[idx]}`;
}

function getProgressStrokeColor(percent: number): string | undefined {
  if (percent >= 90) {
    return "#ff4d4f";
  }
  if (percent >= 80) {
    return "#faad14";
  }
  return undefined;
}

interface QuotaFormValues {
  softGb: number;
  hardGb: number;
  inodeSoft: number;
  inodeHard: number;
}

interface Props {
  refreshToken: boolean;
}

export const StorageQuotaManagement: React.FC<Props> = ({ refreshToken }) => {
  const t = useI18nTranslateToString();
  const { message } = App.useApp();

  const { activatedClusters, defaultCluster } = useStore(ClusterInfoStore);
  const activatedClusterList = useMemo(() => Object.values(activatedClusters), [activatedClusters]);

  const initialClusterId =
    publicConfig.STORAGE_QUOTA?.clusterId ||
    defaultCluster?.id ||
    activatedClusterList[0]?.id;

  const [selectedClusterId, setSelectedClusterId] = useState<string | undefined>(initialClusterId);
  const [searchText, setSearchText] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [syncing, setSyncing] = useState(false);

  const [editingUser, setEditingUser] = useState<UserStorageQuotaInfo | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);
  const [form] = Form.useForm<QuotaFormValues>();

  useEffect(() => {
    if (!selectedClusterId && initialClusterId) {
      setSelectedClusterId(initialClusterId);
    }
  }, [initialClusterId, selectedClusterId]);

  const promiseFn = useCallback(async () => {
    return await api.listStorageQuotas({
      query: { cluster: selectedClusterId },
    });
  }, [selectedClusterId]);

  const { data, isLoading, error, reload } = useAsync({
    promiseFn,
    watch: `${refreshToken}-${selectedClusterId ?? ""}`,
  });

  const filteredUsers = useMemo(() => {
    const users = data?.users ?? [];
    const query = searchText.trim().toLowerCase();

    return users.filter((user) => {
      if (statusFilter !== "all" && user.status !== statusFilter) {
        return false;
      }
      if (!query) {
        return true;
      }
      return (
        user.username.toLowerCase().includes(query) ||
        user.name.toLowerCase().includes(query) ||
        String(user.uid).includes(query)
      );
    });
  }, [data?.users, searchText, statusFilter]);

  const defaultSoftGb = data?.defaultSoftGb ?? publicConfig.STORAGE_QUOTA?.defaultSoftGb ?? 80;
  const defaultHardGb = data?.defaultHardGb ?? publicConfig.STORAGE_QUOTA?.defaultHardGb ?? 120;
  const defaultInodeSoft = data?.defaultInodeSoft ?? publicConfig.STORAGE_QUOTA?.defaultInodeSoft ?? 300000;
  const defaultInodeHard = data?.defaultInodeHard ?? publicConfig.STORAGE_QUOTA?.defaultInodeHard ?? 500000;
  const minUid = data?.minUid ?? publicConfig.STORAGE_QUOTA?.minUid ?? 2000;

  const presets = useMemo(() => [
    {
      key: "default",
      label: defaultSoftGb === 80 && defaultHardGb === 120
        ? t(p("modal.presetDefault"))
        : `${defaultSoftGb}G/${defaultHardGb}G`,
      softGb: defaultSoftGb,
      hardGb: defaultHardGb,
      inodeSoft: defaultInodeSoft,
      inodeHard: defaultInodeHard,
    },
    {
      key: "advanced",
      label: t(p("modal.presetAdvanced")),
      softGb: 200,
      hardGb: 250,
      inodeSoft: 600000,
      inodeHard: 1000000,
    },
    {
      key: "largeModel",
      label: t(p("modal.presetLargeModel")),
      softGb: 500,
      hardGb: 600,
      inodeSoft: 1500000,
      inodeHard: 2000000,
    },
    {
      key: "unlimited",
      label: t(p("modal.presetUnlimited")),
      softGb: 0,
      hardGb: 0,
      inodeSoft: 0,
      inodeHard: 0,
    },
  ], [defaultSoftGb, defaultHardGb, defaultInodeSoft, defaultInodeHard, t]);

  const openEditModal = (user: UserStorageQuotaInfo) => {
    setEditingUser(user);
    form.setFieldsValue({
      softGb: user.softGb,
      hardGb: user.hardGb,
      inodeSoft: user.inodeSoft,
      inodeHard: user.inodeHard,
    });
  };

  const handleApplyPreset = (preset: QuotaFormValues) => {
    form.setFieldsValue(preset);
  };

  const handleSubmitEdit = async () => {
    if (!editingUser) {
      return;
    }

    const values = await form.validateFields();
    const { softGb, hardGb, inodeSoft, inodeHard } = values;

    const validBlocks = (softGb === 0 && hardGb === 0) || (softGb > 0 && hardGb >= softGb);
    if (!validBlocks) {
      message.error(t(p("modal.blockLimitInvalid")));
      return;
    }

    const validInodes = (inodeSoft === 0 && inodeHard === 0) || (inodeSoft > 0 && inodeHard >= inodeSoft);
    if (!validInodes) {
      message.error(t(p("modal.inodeLimitInvalid")));
      return;
    }

    setSubmitting(true);
    try {
      await api.setStorageQuota({
        body: {
          cluster: selectedClusterId || data?.cluster,
          username: editingUser.username,
          softGb,
          hardGb,
          inodeSoft,
          inodeHard,
        },
      })
        .httpError(400, (e) => {
          message.error(t(p("modal.invalidArgument"), [e.message]));
        })
        .httpError(403, () => {
          message.error(t(p("modal.uidNotAllowed")));
        })
        .httpError(404, () => {
          message.error(t(p("modal.userNotFound")));
        })
        .httpError(412, () => {
          message.error(t(p("modal.featureDisabled")));
        })
        .then(() => {
          message.success(t(p("modal.updateSuccess"), [editingUser.username]));
          setEditingUser(undefined);
          reload();
        });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSyncDefaults = async () => {
    setSyncing(true);
    try {
      await api.syncDefaultStorageQuotas({
        body: { cluster: selectedClusterId || data?.cluster },
      })
        .httpError(404, () => {
          message.error(t(p("modal.userNotFound")));
        })
        .httpError(412, () => {
          message.error(t(p("modal.featureDisabled")));
        })
        .then((res) => {
          if (res.syncedCount > 0) {
            message.success(t(p("syncSuccess"), [res.syncedCount]));
          } else {
            message.info(t(p("syncNoop")));
          }
          reload();
        });
    } finally {
      setSyncing(false);
    }
  };

  const renderStatusTag = (record: UserStorageQuotaInfo) => {
    const graceInfo = record.blockGrace || record.fileGrace;
    switch (record.status) {
      case "over":
        return <Tag color="error">{t(p("statusOver"))}</Tag>;
      case "grace": {
        const tag = <Tag color="warning">{t(p("statusGrace"))}</Tag>;
        return graceInfo
          ? <Tooltip title={t(p("table.graceTip"), [graceInfo])}>{tag}</Tooltip>
          : tag;
      }
      case "unlimited":
        return <Tag color="blue">{t(p("statusUnlimited"))}</Tag>;
      default:
        return <Tag color="success">{t(p("statusOk"))}</Tag>;
    }
  };

  const columns: ColumnsType<UserStorageQuotaInfo> = [
    {
      title: t(p("table.username")),
      dataIndex: "username",
      key: "username",
      sorter: (a, b) => a.username.localeCompare(b.username),
      render: (username: string) => <Typography.Text strong>{username}</Typography.Text>,
    },
    {
      title: t(p("table.name")),
      dataIndex: "name",
      key: "name",
      render: (name: string) => name || "-",
    },
    {
      title: t(p("table.uid")),
      dataIndex: "uid",
      key: "uid",
      width: 90,
      sorter: (a, b) => a.uid - b.uid,
    },
    {
      title: t(p("table.usedGb")),
      dataIndex: "usedGb",
      key: "usedGb",
      sorter: (a, b) => a.usedBytes - b.usedBytes,
      render: (_: number, record: UserStorageQuotaInfo) => {
        const percent = record.hardGb > 0
          ? Math.min(100, Math.round((record.usedGb / record.hardGb) * 100))
          : 0;
        return (
          <Space direction="vertical" size={2} style={{ minWidth: 120 }}>
            <span>{record.usedGb.toFixed(2)} GB</span>
            {record.hardGb > 0 && (
              <Progress
                percent={percent}
                size="small"
                showInfo={false}
                strokeColor={getProgressStrokeColor(percent)}
                status={percent >= 100 ? "exception" : "normal"}
              />
            )}
          </Space>
        );
      },
    },
    {
      title: t(p("table.blockLimits")),
      key: "blockLimits",
      render: (_: unknown, record: UserStorageQuotaInfo) => (
        record.softGb === 0 && record.hardGb === 0
          ? <Typography.Text type="secondary">{t(p("table.unlimited"))}</Typography.Text>
          : <span>{record.softGb} GB / {record.hardGb} GB</span>
      ),
    },
    {
      title: t(p("table.inodes")),
      key: "inodes",
      render: (_: unknown, record: UserStorageQuotaInfo) => {
        const limitText = record.inodeSoft === 0 && record.inodeHard === 0
          ? t(p("table.unlimited"))
          : `${record.inodeSoft.toLocaleString()} / ${record.inodeHard.toLocaleString()}`;
        return <span>{record.inodeUsed.toLocaleString()} / {limitText}</span>;
      },
    },
    {
      title: t(p("table.status")),
      dataIndex: "status",
      key: "status",
      width: 110,
      render: (_: string, record: UserStorageQuotaInfo) => renderStatusTag(record),
    },
    {
      title: t(p("table.action")),
      key: "action",
      width: 120,
      render: (_: unknown, record: UserStorageQuotaInfo) => (
        <Button
          type="link"
          size="small"
          icon={<EditOutlined />}
          onClick={() => openEditModal(record)}
        >
          {t(p("table.editQuota"))}
        </Button>
      ),
    },
  ];

  return (
    <div>
      {error && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message={error.message}
        />
      )}

      {data && data.disks.length > 0 && (
        <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
          {data.disks.map((disk: DiskUsageInfo) => (
            <Col xs={24} md={12} key={disk.mountPoint}>
              <Card
                size="small"
                title={(
                  <Space>
                    <HddOutlined />
                    <span>{disk.mountPoint}</span>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      ({disk.filesystem})
                    </Typography.Text>
                  </Space>
                )}
              >
                <Progress
                  percent={disk.usePercent}
                  strokeColor={getProgressStrokeColor(disk.usePercent)}
                  status={disk.usePercent >= 90 ? "exception" : "active"}
                />
                <Typography.Text type="secondary">
                  {t(p("usedOfTotal"), [
                    formatBytes(disk.usedBytes),
                    formatBytes(disk.totalBytes),
                    formatBytes(disk.availableBytes),
                  ])}
                </Typography.Text>
              </Card>
            </Col>
          ))}
        </Row>
      )}

      <FilterFormContainer>
        <Space wrap style={{ width: "100%", justifyContent: "space-between" }}>
          <Space wrap>
            {activatedClusterList.length > 1 && (
              <Select
                style={{ minWidth: 160 }}
                value={selectedClusterId}
                onChange={(val) => setSelectedClusterId(val)}
                options={activatedClusterList.map((c) => ({
                  label: c.name,
                  value: c.id,
                }))}
              />
            )}

            <Input
              allowClear
              prefix={<SearchOutlined />}
              placeholder={t(p("searchPlaceholder"))}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              style={{ width: 260 }}
            />

            <Select
              value={statusFilter}
              onChange={setStatusFilter}
              style={{ width: 140 }}
              options={[
                { label: t(p("statusFilterAll")), value: "all" },
                { label: t(p("statusOk")), value: "ok" },
                { label: t(p("statusGrace")), value: "grace" },
                { label: t(p("statusOver")), value: "over" },
                { label: t(p("statusUnlimited")), value: "unlimited" },
              ]}
            />

            {data && (
              <Space size="small">
                <Tag>{t(p("mountPointLabel"))}: {data.mountPoint}</Tag>
                <Tag>{t(p("minUidLabel"))}: {data.minUid}</Tag>
              </Space>
            )}
          </Space>

          <Popconfirm
            title={t(p("syncDefaultsConfirm"), [minUid, defaultSoftGb, defaultHardGb])}
            onConfirm={handleSyncDefaults}
          >
            <Button
              type="primary"
              icon={<SyncOutlined />}
              loading={syncing}
            >
              {t(p("syncDefaults"))}
            </Button>
          </Popconfirm>
        </Space>
      </FilterFormContainer>

      <Table
        rowKey="username"
        columns={columns}
        dataSource={filteredUsers}
        loading={isLoading}
        pagination={{
          showSizeChanger: true,
          defaultPageSize: 20,
        }}
        scroll={{ x: true }}
      />

      <Modal
        open={Boolean(editingUser)}
        title={editingUser ? t(p("modal.title"), [editingUser.username]) : ""}
        onOk={handleSubmitEdit}
        onCancel={() => setEditingUser(undefined)}
        confirmLoading={submitting}
        destroyOnClose
      >
        {editingUser && (
          <>
            <Descriptions size="small" column={2} style={{ marginBottom: 16 }}>
              <Descriptions.Item label={t(p("table.username"))}>
                {editingUser.username}
              </Descriptions.Item>
              <Descriptions.Item label={t(p("table.uid"))}>
                {editingUser.uid}
              </Descriptions.Item>
              <Descriptions.Item label={t(p("table.name"))}>
                {editingUser.name || "-"}
              </Descriptions.Item>
              <Descriptions.Item label={t(p("table.usedGb"))}>
                {editingUser.usedGb.toFixed(2)} GB
              </Descriptions.Item>
            </Descriptions>

            <div style={{ marginBottom: 16 }}>
              <Typography.Text strong style={{ display: "block", marginBottom: 8 }}>
                {t(p("modal.quickPresets"))}
              </Typography.Text>
              <Space wrap>
                {presets.map((preset) => (
                  <Button
                    key={preset.key}
                    size="small"
                    onClick={() => handleApplyPreset({
                      softGb: preset.softGb,
                      hardGb: preset.hardGb,
                      inodeSoft: preset.inodeSoft,
                      inodeHard: preset.inodeHard,
                    })}
                  >
                    {preset.label}
                  </Button>
                ))}
              </Space>
            </div>

            <Form form={form} layout="vertical">
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item
                    name="softGb"
                    label={t(p("modal.softGb"))}
                    rules={[{ required: true }]}
                  >
                    <InputNumber min={0} max={4096} precision={0} style={{ width: "100%" }} />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item
                    name="hardGb"
                    label={t(p("modal.hardGb"))}
                    rules={[{ required: true }]}
                  >
                    <InputNumber min={0} max={4096} precision={0} style={{ width: "100%" }} />
                  </Form.Item>
                </Col>
              </Row>

              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item
                    name="inodeSoft"
                    label={t(p("modal.inodeSoft"))}
                    rules={[{ required: true }]}
                  >
                    <InputNumber min={0} max={100000000} precision={0} style={{ width: "100%" }} />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item
                    name="inodeHard"
                    label={t(p("modal.inodeHard"))}
                    rules={[{ required: true }]}
                  >
                    <InputNumber min={0} max={100000000} precision={0} style={{ width: "100%" }} />
                  </Form.Item>
                </Col>
              </Row>

              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {t(p("modal.limitHint"))}
              </Typography.Text>
            </Form>
          </>
        )}
      </Modal>
    </div>
  );
};

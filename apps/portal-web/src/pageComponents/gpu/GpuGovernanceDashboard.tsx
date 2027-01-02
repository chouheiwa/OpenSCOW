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
  CopyOutlined,
  ExclamationCircleOutlined,
  PlusOutlined,
  SafetyCertificateOutlined,
  ThunderboltOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import {
  Alert,
  App,
  Badge,
  Button,
  Card,
  Col,
  Descriptions,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Progress,
  Result,
  Row,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import React, { useCallback, useEffect, useState } from "react";
import { api } from "src/apis";
import { useI18nTranslateToString } from "src/i18n";
import {
  GpuDeviceTelemetry,
  GpuLeaseInfo,
  GpuTelemetryResponse,
  NodeGpuTelemetry,
  RecommendGpusResponse,
  RunGpuDoctorResponse,
} from "src/models/gpuGovernance";

interface Props {
  clusterId: string;
  telemetry: GpuTelemetryResponse;
  currentUserId: string;
  onRefresh: () => void;
}

const BYTES_PER_GIB = 1024 ** 3;

function formatGb(bytes: number): string {
  return `${(bytes / BYTES_PER_GIB).toFixed(1)} GiB`;
}

export const GpuGovernanceDashboard: React.FC<Props> = ({
  clusterId,
  telemetry,
  currentUserId,
  onRefresh,
}) => {
  const t = useI18nTranslateToString();
  const { message, modal } = App.useApp();

  const [recommendLoading, setRecommendLoading] = useState(false);
  const [recommendResult, setRecommendResult] = useState<RecommendGpusResponse | undefined>();
  const [leases, setLeases] = useState<GpuLeaseInfo[]>([]);
  const [leasesLoading, setLeasesLoading] = useState(false);
  const [doctorReport, setDoctorReport] = useState<RunGpuDoctorResponse | undefined>();
  const [doctorLoading, setDoctorLoading] = useState(false);
  const [leaseModalOpen, setLeaseModalOpen] = useState(false);
  const [leaseSubmitting, setLeaseSubmitting] = useState(false);

  const [recommendForm] = Form.useForm();
  const [leaseForm] = Form.useForm();

  const loadLeases = useCallback(async () => {
    setLeasesLoading(true);
    try {
      const res = await api.listGpuLeases({ query: { cluster: clusterId } });
      setLeases(res.leases);
    } catch {
      // ignore initial error when backend unavailable
    } finally {
      setLeasesLoading(false);
    }
  }, [clusterId]);

  const loadDoctor = useCallback(async () => {
    setDoctorLoading(true);
    try {
      const res = await api.runGpuDoctor({ query: { cluster: clusterId } });
      setDoctorReport(res);
    } catch {
      // ignore
    } finally {
      setDoctorLoading(false);
    }
  }, [clusterId]);

  useEffect(() => {
    if (telemetry.enabled) {
      void loadLeases();
      void loadDoctor();
    }
  }, [telemetry.enabled, loadLeases, loadDoctor]);

  if (!telemetry.enabled) {
    return (
      <Result
        status="info"
        title={t("pages.gpu.notEnabledTitle")}
        subTitle={t("pages.gpu.notEnabledDesc")}
      />
    );
  }

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      message.success(t("pages.gpu.copied"));
    } catch {
      message.warning(text);
    }
  };

  const renderOwnershipTag = (gpu: GpuDeviceTelemetry) => {
    switch (gpu.ownershipClass) {
      case "idle":
        return <Tag color="green">{t("pages.gpu.badgeIdle")}</Tag>;
      case "slurm_job":
        return <Tag color="blue">{t("pages.gpu.badgeSlurm")}</Tag>;
      case "docker_container":
        return <Tag color="purple">{t("pages.gpu.badgeDocker")}</Tag>;
      case "host_process":
        return <Tag color="orange">{t("pages.gpu.badgeHost")}</Tag>;
      case "hardware_fault":
        return <Tag color="red" icon={<ExclamationCircleOutlined />}>{t("pages.gpu.badgeFault")}</Tag>;
      default:
        return <Tag>{gpu.ownershipClass}</Tag>;
    }
  };

  const handleRecommend = async (values: {
    vramGb: number;
    gpuCount: number;
    mode: "slurm" | "container";
    preferredArchitecture?: string;
  }) => {
    setRecommendLoading(true);
    try {
      const res = await api.recommendGpus({
        body: {
          cluster: clusterId,
          vramMb: Math.round((values.vramGb ?? 16) * 1024),
          gpuCount: values.gpuCount ?? 1,
          mode: values.mode ?? "slurm",
          preferredArchitecture: values.preferredArchitecture?.trim() || undefined,
        },
      });
      setRecommendResult(res);
    } catch {
      message.error("Failed to compute recommendation");
    } finally {
      setRecommendLoading(false);
    }
  };

  const handleRequestLease = async (values: {
    nodeName: string;
    gpuIndicesRaw: string;
    workloadMode: "container" | "slurm" | "exclusive";
    durationMinutes: number;
    purpose: string;
    yieldWilling?: boolean;
  }) => {
    const indices = values.gpuIndicesRaw
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n >= 0);
    if (indices.length === 0) {
      message.error("Please enter at least one valid GPU index.");
      return;
    }

    setLeaseSubmitting(true);
    try {
      const res = await api.requestGpuLease({
        body: {
          cluster: clusterId,
          nodeName: values.nodeName,
          gpuIndices: indices,
          workloadMode: values.workloadMode,
          durationMinutes: values.durationMinutes,
          purpose: values.purpose || "",
          yieldWilling: Boolean(values.yieldWilling),
        },
      });
      message.success(`Lease ${res.lease.leaseId} (${res.lease.status})`);
      if (res.warnings.length > 0) {
        message.warning(res.warnings[0]);
      }
      setLeaseModalOpen(false);
      leaseForm.resetFields();
      await loadLeases();
      onRefresh();
    } catch {
      message.error("Failed to request lease");
    } finally {
      setLeaseSubmitting(false);
    }
  };

  const handleReleaseLease = async (leaseId: string) => {
    try {
      const res = await api.releaseGpuLease({ body: { leaseId } });
      if (!res.released) {
        modal.warning({
          title: t("pages.gpu.leaseBlockedTitle"),
          content: (
            <div>
              <Typography.Paragraph>{res.message}</Typography.Paragraph>
              <ul>
                {res.remainingProcesses.map((p) => (
                  <li key={p.pid}>
                    PID {p.pid} ({p.username}) - {p.usedMemoryMb} MiB - <code>{p.command}</code>
                  </li>
                ))}
              </ul>
            </div>
          ),
        });
      } else {
        message.success(res.message);
        await loadLeases();
        onRefresh();
      }
    } catch {
      message.error("Failed to release lease");
    }
  };

  const handleCancelLease = async (leaseId: string) => {
    try {
      await api.cancelGpuLease({ body: { leaseId, reason: "Cancelled from Portal UI" } });
      message.success(`Cancelled lease ${leaseId}`);
      await loadLeases();
    } catch {
      message.error("Failed to cancel lease");
    }
  };

  const renderNodeSection = (node: NodeGpuTelemetry) => {
    const rootDisk = node.disks.find((d) => d.isRoot);
    const dataDisk = node.disks.find((d) => d.isDataMount);

    return (
      <Card
        key={node.nodeName}
        style={{ marginBottom: 16 }}
        title={(
          <Space wrap>
            <Typography.Text strong>{node.nodeName}</Typography.Text>
            <Tag>{node.partition}</Tag>
            {node.reachable ? (
              <Badge status="success" text={node.host} />
            ) : (
              <Badge status="error" text={`${t("pages.gpu.nodeUnreachable")}: ${node.errorMessage}`} />
            )}
          </Space>
        )}
        extra={(
          <Space wrap size="middle">
            <Tag color={node.hostRamBelowMargin ? "red" : "default"}>
              {t("pages.gpu.hostRamLabel")}: {(node.hostRamAvailableMb / 1024).toFixed(0)} /{" "}
              {(node.hostRamTotalMb / 1024).toFixed(0)} GiB
            </Tag>
            {rootDisk ? (
              <Tag color={rootDisk.belowSafetyMargin ? "red" : "default"}>
                {t("pages.gpu.rootDiskLabel")}: {formatGb(rootDisk.availableBytes)}
              </Tag>
            ) : null}
            {dataDisk ? (
              <Tag color={dataDisk.belowSafetyMargin ? "orange" : "default"}>
                {t("pages.gpu.dataDiskLabel")}: {formatGb(dataDisk.availableBytes)}
              </Tag>
            ) : null}
          </Space>
        )}
      >
        {node.hardwareFaults.length > 0 ? (
          <Alert
            type="error"
            showIcon
            style={{ marginBottom: 12 }}
            message={`Hardware Faults Detected (${node.hardwareFaults.length})`}
            description={node.hardwareFaults.map((f) => f.message).join(" | ")}
          />
        ) : null}

        {node.gpus.length === 0 ? (
          <Empty description="No GPUs reported on this node" />
        ) : (
          <Row gutter={[12, 12]}>
            {node.gpus.map((gpu) => {
              const vramPct = gpu.memoryTotalMb > 0
                ? Math.min(100, Math.round((gpu.memoryUsedMb / gpu.memoryTotalMb) * 100))
                : 0;
              const ownerLabel = gpu.ownerDisplayName
                ? `${gpu.ownerUser} (${gpu.ownerDisplayName})`
                : gpu.ownerUser;

              return (
                <Col xs={24} sm={12} lg={8} xl={6} key={`${node.nodeName}-${gpu.index}`}>
                  <Card
                    size="small"
                    style={{
                      borderColor: gpu.ownershipClass === "hardware_fault"
                        ? "#ff4d4f"
                        : gpu.idleWarning
                          ? "#faad14"
                          : undefined,
                    }}
                    title={(
                      <Space size={4}>
                        <Typography.Text strong>GPU {gpu.index}</Typography.Text>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          {gpu.name.replace(/^NVIDIA\s+/i, "")}
                        </Typography.Text>
                      </Space>
                    )}
                  >
                    <Space wrap size={[4, 4]} style={{ marginBottom: 8 }}>
                      {renderOwnershipTag(gpu)}
                      {gpu.isProtected ? (
                        <Tag color="geekblue" icon={<SafetyCertificateOutlined />}>
                          {t("pages.gpu.badgeProtected")}
                        </Tag>
                      ) : null}
                      {gpu.idleWarning ? (
                        <Tooltip title="High VRAM held with near-zero GPU utilization">
                          <Tag color="gold" icon={<WarningOutlined />}>
                            {t("pages.gpu.badgeIdleHolding", [gpu.idleHoldingMinutes])}
                          </Tag>
                        </Tooltip>
                      ) : null}
                      {gpu.activeLeaseId ? (
                        <Tag color="cyan">Lease: {gpu.activeLeaseUser}</Tag>
                      ) : null}
                    </Space>

                    <div style={{ marginBottom: 6 }}>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        VRAM: {gpu.memoryUsedMb} / {gpu.memoryTotalMb} MiB ({vramPct}%)
                      </Typography.Text>
                      <Progress
                        percent={vramPct}
                        size="small"
                        showInfo={false}
                        status={gpu.ownershipClass === "hardware_fault" ? "exception" : "normal"}
                      />
                    </div>

                    <Space split="·" style={{ fontSize: 12, marginBottom: 6 }}>
                      <span>Util {gpu.utilizationGpuPercent}%</span>
                      <span>{gpu.temperatureC}°C</span>
                      <span>{gpu.powerDrawW.toFixed(0)}/{gpu.powerLimitW.toFixed(0)}W</span>
                    </Space>

                    <div style={{ fontSize: 12 }}>
                      {gpu.ownershipClass === "slurm_job" ? (
                        <Typography.Text>
                          Owner: <b>{ownerLabel}</b> · Job #{gpu.slurmJobId} ({gpu.slurmPartition || node.partition})
                        </Typography.Text>
                      ) : gpu.ownershipClass === "docker_container" ? (
                        <Typography.Text>
                          Container: <b>{gpu.containerName}</b> ({ownerLabel || "docker"})
                        </Typography.Text>
                      ) : gpu.ownershipClass === "host_process" ? (
                        <Typography.Text>
                          Host user: <b>{ownerLabel}</b>
                        </Typography.Text>
                      ) : gpu.ownershipClass === "hardware_fault" ? (
                        <Typography.Text type="danger">{gpu.faultReason}</Typography.Text>
                      ) : (
                        <Typography.Text type="secondary">Ready for scheduling</Typography.Text>
                      )}
                    </div>
                  </Card>
                </Col>
              );
            })}
          </Row>
        )}
      </Card>
    );
  };

  return (
    <div>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message={t("pages.gpu.safetyBanner")}
      />

      {telemetry.storageGuidance?.nearOrOverQuota ? (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message={`Storage Quota Warning (${telemetry.storageGuidance.usedGb.toFixed(1)} / `
            + `${telemetry.storageGuidance.softGb} GiB)`}
          description={telemetry.storageGuidance.warningMessage}
        />
      ) : null}

      <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
        <Col xs={12} sm={8} md={4}>
          <Card size="small"><Statistic title={t("pages.gpu.statTotal")} value={telemetry.summary.totalGpus} /></Card>
        </Col>
        <Col xs={12} sm={8} md={4}>
          <Card size="small">
            <Statistic
              title={t("pages.gpu.statIdle")}
              value={telemetry.summary.idleGpus}
              valueStyle={{ color: "#3f8600" }}
            />
          </Card>
        </Col>
        <Col xs={12} sm={8} md={4}>
          <Card size="small"><Statistic title={t("pages.gpu.statSlurm")} value={telemetry.summary.slurmGpus} /></Card>
        </Col>
        <Col xs={12} sm={8} md={4}>
          <Card size="small"><Statistic title={t("pages.gpu.statDocker")} value={telemetry.summary.dockerGpus} /></Card>
        </Col>
        <Col xs={12} sm={8} md={4}>
          <Card size="small"><Statistic title={t("pages.gpu.statHost")} value={telemetry.summary.hostGpus} /></Card>
        </Col>
        <Col xs={12} sm={8} md={4}>
          <Card size="small">
            <Statistic
              title={t("pages.gpu.statIdleWarn")}
              value={telemetry.summary.idleWarningGpus + telemetry.summary.faultedGpus}
              valueStyle={{
                color: (telemetry.summary.idleWarningGpus + telemetry.summary.faultedGpus) > 0
                  ? "#cf1322"
                  : undefined,
              }}
            />
          </Card>
        </Col>
      </Row>

      <Tabs
        items={[
          {
            key: "matrix",
            label: t("pages.gpu.tabMatrix"),
            children: (
              <div>
                {telemetry.nodes.map(renderNodeSection)}
                {telemetry.storageGuidance && Object.keys(telemetry.storageGuidance.sharedCacheEnv).length > 0 ? (
                  <Card size="small" title="OpenSCOW Shared Cache Environment Variables">
                    <Descriptions size="small" column={2} bordered>
                      {Object.entries(telemetry.storageGuidance.sharedCacheEnv).map(([k, v]) => (
                        <Descriptions.Item key={k} label={<code>{k}</code>}>
                          <code>{v}</code>
                        </Descriptions.Item>
                      ))}
                    </Descriptions>
                  </Card>
                ) : null}
              </div>
            ),
          },
          {
            key: "recommend",
            label: t("pages.gpu.tabRecommend"),
            children: (
              <div>
                <Card style={{ marginBottom: 16 }}>
                  <Form
                    form={recommendForm}
                    layout="inline"
                    initialValues={{ vramGb: 16, gpuCount: 1, mode: "slurm" }}
                    onFinish={handleRecommend}
                  >
                    <Form.Item name="vramGb" label={t("pages.gpu.recommendVramGb")}>
                      <InputNumber min={1} max={160} />
                    </Form.Item>
                    <Form.Item name="gpuCount" label={t("pages.gpu.recommendGpuCount")}>
                      <InputNumber min={1} max={8} />
                    </Form.Item>
                    <Form.Item name="mode" label={t("pages.gpu.recommendMode")}>
                      <Select
                        style={{ width: 130 }}
                        options={[
                          { value: "slurm", label: "Slurm" },
                          { value: "container", label: "Container" },
                        ]}
                      />
                    </Form.Item>
                    <Form.Item name="preferredArchitecture" label={t("pages.gpu.recommendArch")}>
                      <Input placeholder="e.g. 4090, A100" style={{ width: 160 }} />
                    </Form.Item>
                    <Form.Item>
                      <Button
                        type="primary"
                        htmlType="submit"
                        icon={<ThunderboltOutlined />}
                        loading={recommendLoading}
                      >
                        {t("pages.gpu.recommendButton")}
                      </Button>
                    </Form.Item>
                  </Form>
                </Card>

                {recommendResult ? (
                  recommendResult.best ? (
                    <Card
                      title={`${t("pages.gpu.recommendBestTitle")}: ${recommendResult.best.nodeName} `
                        + `(Score ${recommendResult.best.scoreBreakdown.totalScore}/100)`}
                      extra={(
                        <Button icon={<CopyOutlined />} onClick={() => copyText(recommendResult.best!.launchSnippet)}>
                          {t("pages.gpu.recommendCopySnippet")}
                        </Button>
                      )}
                    >
                      {recommendResult.best.warnings.map((w, i) => (
                        <Alert key={i} type="warning" showIcon message={w} style={{ marginBottom: 8 }} />
                      ))}
                      <Descriptions bordered size="small" column={2} style={{ marginBottom: 12 }}>
                        <Descriptions.Item label="Node / Model">
                          {recommendResult.best.nodeName} ({recommendResult.best.gpuModel})
                        </Descriptions.Item>
                        <Descriptions.Item label="CUDA_VISIBLE_DEVICES">
                          <Tag color="green">{recommendResult.best.cudaVisibleDevices}</Tag>
                        </Descriptions.Item>
                        <Descriptions.Item label={t("pages.gpu.recommendForbidden")}>
                          {recommendResult.best.forbiddenGpuIndices.length > 0
                            ? recommendResult.best.forbiddenGpuIndices.map((idx) => (
                              <Tag color="red" key={idx}>GPU {idx}</Tag>
                            ))
                            : "None"}
                        </Descriptions.Item>
                        <Descriptions.Item label="Thread Caps">
                          OMP_NUM_THREADS={recommendResult.best.ompNumThreads},{" "}
                          MKL_NUM_THREADS={recommendResult.best.mklNumThreads}
                        </Descriptions.Item>
                      </Descriptions>
                      <pre style={{ background: "#f5f5f5", padding: 12, borderRadius: 6, overflowX: "auto" }}>
                        {recommendResult.best.launchSnippet}
                      </pre>
                    </Card>
                  ) : (
                    <Alert
                      type="warning"
                      showIcon
                      message={t("pages.gpu.recommendNoMatch")}
                      description={recommendResult.rejectedNodes.map((r) => `${r.nodeName}: ${r.reason}`).join("; ")}
                    />
                  )
                ) : null}
              </div>
            ),
          },
          {
            key: "leases",
            label: `${t("pages.gpu.tabLeases")} (`
              + `${leases.filter((l) => l.status === "active" || l.status === "queued").length})`,
            children: (
              <div>
                <Space style={{ marginBottom: 12 }}>
                  <Button type="primary" icon={<PlusOutlined />} onClick={() => setLeaseModalOpen(true)}>
                    {t("pages.gpu.leaseRequestButton")}
                  </Button>
                  <Button onClick={loadLeases} loading={leasesLoading}>
                    {t("button.refreshButton")}
                  </Button>
                </Space>
                <Table<GpuLeaseInfo>
                  rowKey="leaseId"
                  loading={leasesLoading}
                  dataSource={leases}
                  size="small"
                  columns={[
                    { title: "Lease ID", dataIndex: "leaseId" },
                    { title: "Node", dataIndex: "nodeName" },
                    { title: "GPUs", render: (_, r) => r.gpuIndices.map((i) => <Tag key={i}>GPU {i}</Tag>) },
                    { title: "Owner", render: (_, r) => `${r.requesterUserId} (${r.requesterName})` },
                    { title: "Mode", dataIndex: "workloadMode" },
                    {
                      title: "Status",
                      render: (_, r) => (
                        <Tag color={r.status === "active" ? "green" : r.status === "queued" ? "gold" : "default"}>
                          {r.status}{r.queuePosition > 0 ? ` (#${r.queuePosition})` : ""}
                        </Tag>
                      ),
                    },
                    {
                      title: "Yield",
                      render: (_, r) => (r.yieldWilling ? <Tag color="cyan">YIELD_GPU.flag</Tag> : "-"),
                    },
                    { title: "Expires At", dataIndex: "expiresAt", render: (v) => v || "-" },
                    {
                      title: "Action",
                      render: (_, r) => {
                        const isOwner = r.requesterUserId === currentUserId;
                        if (!isOwner) { return "-"; }
                        if (r.status === "active" || r.status === "releasing") {
                          return (
                            <Button size="small" type="link" onClick={() => handleReleaseLease(r.leaseId)}>
                              {t("pages.gpu.leaseReleaseButton")}
                            </Button>
                          );
                        }
                        if (r.status === "queued") {
                          return (
                            <Button size="small" type="link" danger onClick={() => handleCancelLease(r.leaseId)}>
                              {t("pages.gpu.leaseCancelButton")}
                            </Button>
                          );
                        }
                        return "-";
                      },
                    },
                  ]}
                />
              </div>
            ),
          },
          {
            key: "doctor",
            label: t("pages.gpu.tabDoctor"),
            children: (
              <div>
                <Space style={{ marginBottom: 12 }}>
                  <Button onClick={loadDoctor} loading={doctorLoading}>
                    {t("pages.gpu.doctorRunButton")}
                  </Button>
                  {doctorReport ? (
                    <Tag color={
                      doctorReport.overallStatus === "healthy"
                        ? "green"
                        : doctorReport.overallStatus === "degraded"
                          ? "gold"
                          : "red"
                    }
                    >
                      Status: {doctorReport.overallStatus.toUpperCase()}
                    </Tag>
                  ) : null}
                </Space>
                {doctorReport && doctorReport.findings.length === 0 ? (
                  <Alert
                    type="success"
                    showIcon
                    icon={<CheckCircleOutlined />}
                    message={t("pages.gpu.doctorNoFindings")}
                  />
                ) : (
                  <Table
                    rowKey={(_, i) => String(i)}
                    loading={doctorLoading}
                    dataSource={doctorReport?.findings ?? []}
                    size="small"
                    columns={[
                      {
                        title: "Severity",
                        dataIndex: "severity",
                        render: (s: string) => (
                          <Tag color={s === "critical" ? "red" : s === "warning" ? "gold" : "blue"}>{s}</Tag>
                        ),
                      },
                      { title: "Category", dataIndex: "category" },
                      { title: "Node", dataIndex: "nodeName" },
                      { title: "Subject", dataIndex: "subject" },
                      { title: "Details", dataIndex: "message" },
                      { title: "Recommendation", dataIndex: "recommendation" },
                    ]}
                  />
                )}
              </div>
            ),
          },
        ]}
      />

      <Modal
        title={t("pages.gpu.leaseModalTitle")}
        open={leaseModalOpen}
        onCancel={() => setLeaseModalOpen(false)}
        onOk={() => leaseForm.submit()}
        confirmLoading={leaseSubmitting}
      >
        <Form
          form={leaseForm}
          layout="vertical"
          initialValues={{
            nodeName: telemetry.nodes[0]?.nodeName,
            gpuIndicesRaw: "0",
            workloadMode: "container",
            durationMinutes: 240,
            yieldWilling: true,
          }}
          onFinish={handleRequestLease}
        >
          <Form.Item name="nodeName" label={t("pages.gpu.leaseNode")} rules={[{ required: true }]}>
            <Select
              options={telemetry.nodes.map((n) => ({ value: n.nodeName, label: `${n.nodeName} (${n.host})` }))}
            />
          </Form.Item>
          <Form.Item name="gpuIndicesRaw" label={t("pages.gpu.leaseGpus")} rules={[{ required: true }]}>
            <Input placeholder="0 or 0,1" />
          </Form.Item>
          <Form.Item name="workloadMode" label={t("pages.gpu.recommendMode")}>
            <Select
              options={[
                { value: "container", label: "Interactive Container" },
                { value: "slurm", label: "Slurm Job" },
                { value: "exclusive", label: "Exclusive Multi-GPU" },
              ]}
            />
          </Form.Item>
          <Form.Item name="durationMinutes" label={t("pages.gpu.leaseDuration")} rules={[{ required: true }]}>
            <InputNumber min={15} max={1440} style={{ width: "100%" }} />
          </Form.Item>
          <Form.Item name="purpose" label={t("pages.gpu.leasePurpose")} rules={[{ required: true }]}>
            <Input placeholder="e.g. LoRA fine-tuning evaluation" />
          </Form.Item>
          <Form.Item name="yieldWilling" label={t("pages.gpu.leaseYield")} valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};

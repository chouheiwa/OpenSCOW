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
  ExclamationCircleOutlined,
  SafetyCertificateOutlined,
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
  Modal,
  Progress,
  Row,
  Space,
  Spin,
  Statistic,
  Table,
  Tabs,
  Tag,
  Typography,
} from "antd";
import React, { useCallback, useEffect, useState } from "react";
import { api } from "src/apis";
import {
  GpuDeviceTelemetry,
  GpuLeaseAuditEntry,
  GpuLeaseInfo,
  GpuTelemetryResponse,
  RunGpuDoctorResponse,
} from "src/models/gpuGovernance";

interface Props {
  refreshToken: boolean;
}

const BYTES_PER_GIB = 1024 ** 3;

export const GpuGovernanceManagement: React.FC<Props> = ({ refreshToken }) => {
  const { message, modal } = App.useApp();

  const [loading, setLoading] = useState(false);
  const [telemetry, setTelemetry] = useState<GpuTelemetryResponse | undefined>();
  const [doctor, setDoctor] = useState<RunGpuDoctorResponse | undefined>();
  const [leases, setLeases] = useState<GpuLeaseInfo[]>([]);
  const [audits, setAudits] = useState<GpuLeaseAuditEntry[]>([]);
  const [overrideTarget, setOverrideTarget] = useState<GpuLeaseInfo | undefined>();
  const [overrideSubmitting, setOverrideSubmitting] = useState(false);
  const [overrideForm] = Form.useForm();

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [statusRes, doctorRes, leasesRes, auditRes] = await Promise.all([
        api.getGpuStatus({ query: {} }),
        api.runGpuDoctor({ query: {} }),
        api.listGpuLeases({ query: {} }),
        api.getGpuLeaseAudit({ query: { limit: 100 } }),
      ]);
      setTelemetry(statusRes);
      setDoctor(doctorRes);
      setLeases(leasesRes.leases);
      setAudits(auditRes.entries);
    } catch {
      message.error("Failed to load GPU governance telemetry");
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshToken]);

  const handleRelease = async (lease: GpuLeaseInfo) => {
    try {
      const res = await api.releaseGpuLease({ body: { leaseId: lease.leaseId } });
      if (!res.released) {
        modal.confirm({
          title: `Zero-Residue Check Blocked Release (${lease.leaseId})`,
          content: (
            <div>
              <Typography.Paragraph>{res.message}</Typography.Paragraph>
              <Typography.Paragraph type="secondary">
                OpenSCOW never auto-kills processes. If you have confirmed manually that this lease record
                should be cleared, you may use Admin Force-Override with an audit reason.
              </Typography.Paragraph>
            </div>
          ),
          okText: "Admin Force-Override...",
          onOk: () => setOverrideTarget(lease),
        });
      } else {
        message.success(res.message);
        await loadAll();
      }
    } catch {
      message.error("Failed to release lease");
    }
  };

  const handleConfirmOverride = async (values: { overrideReason: string }) => {
    if (!overrideTarget) { return; }
    setOverrideSubmitting(true);
    try {
      const res = await api.releaseGpuLease({
        body: {
          leaseId: overrideTarget.leaseId,
          forceOverride: true,
          overrideReason: values.overrideReason,
        },
      });
      message.success(res.message);
      setOverrideTarget(undefined);
      overrideForm.resetFields();
      await loadAll();
    } catch {
      message.error("Admin force-override release failed");
    } finally {
      setOverrideSubmitting(false);
    }
  };

  const renderBadge = (gpu: GpuDeviceTelemetry) => {
    switch (gpu.ownershipClass) {
      case "idle": return <Tag color="green">Idle</Tag>;
      case "slurm_job": return <Tag color="blue">Slurm Job</Tag>;
      case "docker_container": return <Tag color="purple">Docker Container</Tag>;
      case "host_process": return <Tag color="orange">Host Process</Tag>;
      case "hardware_fault": return <Tag color="red" icon={<ExclamationCircleOutlined />}>Hardware Fault</Tag>;
      default: return <Tag>{gpu.ownershipClass}</Tag>;
    }
  };

  return (
    <Spin spinning={loading}>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="Hybrid GPU Governance Safety Redline"
        description={
          "Non-Slurm containers and bare host processes are never auto-killed. "
          + "Admin force-override only updates lease state with an immutable audit record."
        }
      />

      {telemetry ? (
        <>
          <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
            <Col xs={12} sm={8} md={4}>
              <Card size="small"><Statistic title="Total GPUs" value={telemetry.summary.totalGpus} /></Card>
            </Col>
            <Col xs={12} sm={8} md={4}>
              <Card size="small">
                <Statistic title="Idle" value={telemetry.summary.idleGpus} valueStyle={{ color: "#3f8600" }} />
              </Card>
            </Col>
            <Col xs={12} sm={8} md={4}>
              <Card size="small"><Statistic title="Slurm" value={telemetry.summary.slurmGpus} /></Card>
            </Col>
            <Col xs={12} sm={8} md={4}>
              <Card size="small"><Statistic title="Docker Shadow" value={telemetry.summary.dockerGpus} /></Card>
            </Col>
            <Col xs={12} sm={8} md={4}>
              <Card size="small"><Statistic title="Host Process" value={telemetry.summary.hostGpus} /></Card>
            </Col>
            <Col xs={12} sm={8} md={4}>
              <Card size="small">
                <Statistic
                  title="Fault / Idle Alert"
                  value={telemetry.summary.faultedGpus + telemetry.summary.idleWarningGpus}
                  valueStyle={{
                    color: (telemetry.summary.faultedGpus + telemetry.summary.idleWarningGpus) > 0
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
                label: `GPU Matrix (${telemetry.cluster})`,
                children: (
                  <div>
                    {telemetry.nodes.map((node) => {
                      const rootDisk = node.disks.find((d) => d.isRoot);
                      const dataDisk = node.disks.find((d) => d.isDataMount);
                      return (
                        <Card
                          key={node.nodeName}
                          style={{ marginBottom: 16 }}
                          title={(
                            <Space>
                              <Typography.Text strong>{node.nodeName}</Typography.Text>
                              <Tag>{node.partition}</Tag>
                              <Badge status={node.reachable ? "success" : "error"} text={node.host} />
                            </Space>
                          )}
                          extra={(
                            <Space wrap>
                              <Tag color={node.hostRamBelowMargin ? "red" : "default"}>
                                RAM Free: {(node.hostRamAvailableMb / 1024).toFixed(0)} GiB
                              </Tag>
                              {rootDisk ? (
                                <Tag color={rootDisk.belowSafetyMargin ? "red" : "default"}>
                                  / Free: {(rootDisk.availableBytes / BYTES_PER_GIB).toFixed(1)} GiB
                                </Tag>
                              ) : null}
                              {dataDisk ? (
                                <Tag color={dataDisk.belowSafetyMargin ? "orange" : "default"}>
                                  {dataDisk.mountPoint} Free: {(dataDisk.availableBytes / BYTES_PER_GIB).toFixed(1)} GiB
                                </Tag>
                              ) : null}
                            </Space>
                          )}
                        >
                          {node.gpus.length === 0 ? (
                            <Empty description="No GPUs detected" />
                          ) : (
                            <Row gutter={[12, 12]}>
                              {node.gpus.map((gpu) => {
                                const pct = gpu.memoryTotalMb > 0
                                  ? Math.min(100, Math.round((gpu.memoryUsedMb / gpu.memoryTotalMb) * 100))
                                  : 0;
                                return (
                                  <Col xs={24} sm={12} lg={8} xl={6} key={gpu.index}>
                                    <Card
                                      size="small"
                                      title={`GPU ${gpu.index} · ${gpu.name.replace(/^NVIDIA\s+/i, "")}`}
                                      style={{
                                        borderColor: gpu.ownershipClass === "hardware_fault"
                                          ? "#ff4d4f"
                                          : gpu.idleWarning
                                            ? "#faad14"
                                            : undefined,
                                      }}
                                    >
                                      <Space wrap size={[4, 4]} style={{ marginBottom: 8 }}>
                                        {renderBadge(gpu)}
                                        {gpu.isProtected ? (
                                          <Tag color="geekblue" icon={<SafetyCertificateOutlined />}>Protected</Tag>
                                        ) : null}
                                        {gpu.idleWarning ? (
                                          <Tag color="gold" icon={<WarningOutlined />}>
                                            Idle {gpu.idleHoldingMinutes}m
                                          </Tag>
                                        ) : null}
                                      </Space>
                                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                        VRAM: {gpu.memoryUsedMb}/{gpu.memoryTotalMb} MiB
                                        {" · "}Util {gpu.utilizationGpuPercent}% · {gpu.powerDrawW.toFixed(0)}W
                                      </Typography.Text>
                                      <Progress percent={pct} size="small" showInfo={false} />
                                      <div style={{ fontSize: 12, marginTop: 4 }}>
                                        {gpu.ownerUser
                                          ? `Owner: ${gpu.ownerUser}`
                                            + (gpu.ownerDisplayName ? ` (${gpu.ownerDisplayName})` : "")
                                          : (gpu.faultReason || "Idle")}
                                        {gpu.containerName ? ` · ${gpu.containerName}` : ""}
                                        {gpu.slurmJobId ? ` · Job #${gpu.slurmJobId}` : ""}
                                      </div>
                                    </Card>
                                  </Col>
                                );
                              })}
                            </Row>
                          )}
                          {node.protectedServices.length > 0 ? (
                            <Descriptions
                              size="small"
                              title="Protected Infrastructure Baseline"
                              bordered
                              style={{ marginTop: 12 }}
                              column={3}
                            >
                              {node.protectedServices.map((svc) => (
                                <Descriptions.Item key={`${svc.kind}-${svc.name}`} label={svc.name}>
                                  <Tag color={svc.status === "healthy" ? "green" : "red"}>{svc.status}</Tag>
                                  <Typography.Text type="secondary">{svc.detail}</Typography.Text>
                                </Descriptions.Item>
                              ))}
                            </Descriptions>
                          ) : null}
                        </Card>
                      );
                    })}
                  </div>
                ),
              },
              {
                key: "doctor",
                label: `Doctor Audit (${doctor?.findings.length ?? 0})`,
                children: doctor && doctor.findings.length === 0 ? (
                  <Alert
                    type="success"
                    showIcon
                    icon={<CheckCircleOutlined />}
                    message="No governance or hardware issues found."
                  />
                ) : (
                  <Table
                    rowKey={(_, i) => String(i)}
                    size="small"
                    dataSource={doctor?.findings ?? []}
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
                      { title: "Message", dataIndex: "message" },
                      { title: "Recommendation", dataIndex: "recommendation" },
                    ]}
                  />
                ),
              },
              {
                key: "leases",
                label: `Leases & Queue (${leases.length})`,
                children: (
                  <Table<GpuLeaseInfo>
                    rowKey="leaseId"
                    size="small"
                    dataSource={leases}
                    columns={[
                      { title: "Lease ID", dataIndex: "leaseId" },
                      { title: "Node", dataIndex: "nodeName" },
                      { title: "GPUs", render: (_, r) => r.gpuIndices.map((i) => <Tag key={i}>GPU {i}</Tag>) },
                      { title: "Requester", render: (_, r) => `${r.requesterUserId} (${r.requesterName})` },
                      { title: "Mode", dataIndex: "workloadMode" },
                      {
                        title: "Status",
                        render: (_, r) => (
                          <Tag color={r.status === "active" ? "green" : r.status === "queued" ? "gold" : "default"}>
                            {r.status}{r.queuePosition > 0 ? ` (#${r.queuePosition})` : ""}
                          </Tag>
                        ),
                      },
                      { title: "Expires At", dataIndex: "expiresAt", render: (v) => v || "-" },
                      {
                        title: "Admin Action",
                        render: (_, r) => (
                          r.status === "active" || r.status === "releasing" ? (
                            <Space>
                              <Button size="small" type="link" onClick={() => handleRelease(r)}>
                                Release Check
                              </Button>
                              <Button size="small" type="link" danger onClick={() => setOverrideTarget(r)}>
                                Override Release
                              </Button>
                            </Space>
                          ) : "-"
                        ),
                      },
                    ]}
                  />
                ),
              },
              {
                key: "audit",
                label: `Lease Audit Trail (${audits.length})`,
                children: (
                  <Table<GpuLeaseAuditEntry>
                    rowKey="id"
                    size="small"
                    dataSource={audits}
                    columns={[
                      { title: "Time", dataIndex: "createdAt" },
                      { title: "Lease ID", dataIndex: "leaseId" },
                      { title: "Action", dataIndex: "action", render: (a: string) => <Tag>{a}</Tag> },
                      { title: "Actor", render: (_, r) => `${r.actorUserId} (${r.actorRole})` },
                      { title: "Details", dataIndex: "details" },
                    ]}
                  />
                ),
              },
            ]}
          />
        </>
      ) : null}

      <Modal
        title={`Admin Force-Override Release: ${overrideTarget?.leaseId ?? ""}`}
        open={Boolean(overrideTarget)}
        onCancel={() => setOverrideTarget(undefined)}
        onOk={() => overrideForm.submit()}
        confirmLoading={overrideSubmitting}
      >
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="This updates the lease state only and will NEVER kill running processes."
        />
        <Form form={overrideForm} layout="vertical" onFinish={handleConfirmOverride}>
          <Form.Item
            name="overrideReason"
            label="Audit Override Reason"
            rules={[{ required: true, message: "Please provide a written audit reason" }]}
          >
            <Input.TextArea
              rows={3}
              placeholder="e.g. Owner confirmed container shutdown; stale telemetry PID verified"
            />
          </Form.Item>
        </Form>
      </Modal>
    </Spin>
  );
};

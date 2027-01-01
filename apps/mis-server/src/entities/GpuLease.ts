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

import { Entity, Index, PrimaryKey, Property } from "@mikro-orm/core";
import { GpuLeaseStatus, GpuLeaseWorkloadMode } from "src/bl/gpuGovernance/types";
import { DATETIME_TYPE } from "src/utils/orm";

@Entity({ tableName: "gpu_lease" })
export class GpuLease {
  @PrimaryKey()
  id!: number;

  @Property({ unique: true, length: 64 })
  leaseId: string;

  @Index()
  @Property({ length: 128 })
  cluster: string;

  @Index()
  @Property({ length: 128 })
  nodeName: string;

  @Property({ type: "json" })
  gpuIndices: number[];

  @Index()
  @Property({ length: 128 })
  requesterUserId: string;

  @Property({ length: 255, default: "" })
  requesterName: string;

  @Property({ length: 128, default: "" })
  accountName: string;

  @Property({ length: 512, default: "" })
  purpose: string;

  @Property({ length: 32, default: "container" })
  workloadMode: GpuLeaseWorkloadMode;

  @Index()
  @Property({ length: 32, default: "queued" })
  status: GpuLeaseStatus;

  @Property({ default: 0 })
  priority: number;

  @Property({ default: 240 })
  durationMinutes: number;

  @Property({ default: false })
  yieldWilling: boolean;

  @Property({ length: 255, default: "" })
  yieldFlagPath: string;

  @Property({ columnType: DATETIME_TYPE })
  createdAt: Date;

  @Property({ columnType: DATETIME_TYPE, nullable: true })
  activatedAt?: Date;

  @Property({ columnType: DATETIME_TYPE, nullable: true })
  expiresAt?: Date;

  @Property({ columnType: DATETIME_TYPE, nullable: true })
  releasedAt?: Date;

  @Property({ default: false })
  releaseResidueChecked: boolean;

  @Property({ length: 128, default: "" })
  releaseOverrideBy: string;

  @Property({ length: 512, default: "" })
  releaseOverrideReason: string;

  @Property({ columnType: DATETIME_TYPE, onUpdate: () => new Date() })
  updatedAt: Date;

  constructor(init: {
    leaseId: string;
    cluster: string;
    nodeName: string;
    gpuIndices: number[];
    requesterUserId: string;
    requesterName?: string;
    accountName?: string;
    purpose?: string;
    workloadMode?: GpuLeaseWorkloadMode;
    status?: GpuLeaseStatus;
    priority?: number;
    durationMinutes?: number;
    yieldWilling?: boolean;
    yieldFlagPath?: string;
    createdAt?: Date;
    activatedAt?: Date;
    expiresAt?: Date;
    releasedAt?: Date;
    releaseResidueChecked?: boolean;
    releaseOverrideBy?: string;
    releaseOverrideReason?: string;
    updatedAt?: Date;
  }) {
    this.leaseId = init.leaseId;
    this.cluster = init.cluster;
    this.nodeName = init.nodeName;
    this.gpuIndices = init.gpuIndices;
    this.requesterUserId = init.requesterUserId;
    this.requesterName = init.requesterName ?? "";
    this.accountName = init.accountName ?? "";
    this.purpose = init.purpose ?? "";
    this.workloadMode = init.workloadMode ?? "container";
    this.status = init.status ?? "queued";
    this.priority = init.priority ?? 0;
    this.durationMinutes = init.durationMinutes ?? 240;
    this.yieldWilling = init.yieldWilling ?? false;
    this.yieldFlagPath = init.yieldFlagPath ?? "";
    this.createdAt = init.createdAt ?? new Date();
    this.activatedAt = init.activatedAt;
    this.expiresAt = init.expiresAt;
    this.releasedAt = init.releasedAt;
    this.releaseResidueChecked = init.releaseResidueChecked ?? false;
    this.releaseOverrideBy = init.releaseOverrideBy ?? "";
    this.releaseOverrideReason = init.releaseOverrideReason ?? "";
    this.updatedAt = init.updatedAt ?? new Date();
  }
}

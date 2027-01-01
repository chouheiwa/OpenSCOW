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
import { DATETIME_TYPE } from "src/utils/orm";

@Entity({ tableName: "gpu_lease_audit_log" })
export class GpuLeaseAuditLog {
  @PrimaryKey()
  id!: number;

  @Index()
  @Property({ length: 64 })
  leaseId: string;

  @Index()
  @Property({ length: 128 })
  cluster: string;

  @Property({ length: 64 })
  action: string;

  @Property({ length: 128 })
  actorUserId: string;

  @Property({ length: 64, default: "user" })
  actorRole: string;

  @Property({ columnType: "text" })
  details: string;

  @Index()
  @Property({ columnType: DATETIME_TYPE })
  createdAt: Date;

  constructor(init: {
    leaseId: string;
    cluster: string;
    action: string;
    actorUserId: string;
    actorRole?: string;
    details: string;
    createdAt?: Date;
  }) {
    this.leaseId = init.leaseId;
    this.cluster = init.cluster;
    this.action = init.action;
    this.actorUserId = init.actorUserId;
    this.actorRole = init.actorRole ?? "user";
    this.details = init.details;
    this.createdAt = init.createdAt ?? new Date();
  }
}

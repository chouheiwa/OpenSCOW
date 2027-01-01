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

import { Migration } from "@mikro-orm/migrations";

export class Migration20270101000000 extends Migration {

  override async up(): Promise<void> {
    this.addSql(
      "create table `gpu_lease` ("
      + "`id` int unsigned not null auto_increment primary key, "
      + "`lease_id` varchar(64) not null, "
      + "`cluster` varchar(128) not null, "
      + "`node_name` varchar(128) not null, "
      + "`gpu_indices` json not null, "
      + "`requester_user_id` varchar(128) not null, "
      + "`requester_name` varchar(255) not null default '', "
      + "`account_name` varchar(128) not null default '', "
      + "`purpose` varchar(512) not null default '', "
      + "`workload_mode` varchar(32) not null default 'container', "
      + "`status` varchar(32) not null default 'queued', "
      + "`priority` int not null default 0, "
      + "`duration_minutes` int not null default 240, "
      + "`yield_willing` tinyint(1) not null default false, "
      + "`yield_flag_path` varchar(255) not null default '', "
      + "`created_at` DATETIME(6) not null, "
      + "`activated_at` DATETIME(6) null, "
      + "`expires_at` DATETIME(6) null, "
      + "`released_at` DATETIME(6) null, "
      + "`release_residue_checked` tinyint(1) not null default false, "
      + "`release_override_by` varchar(128) not null default '', "
      + "`release_override_reason` varchar(512) not null default '', "
      + "`updated_at` DATETIME(6) not null"
      + ") default character set utf8mb4 engine = InnoDB;",
    );
    this.addSql("alter table `gpu_lease` add unique `gpu_lease_lease_id_unique`(`lease_id`);");
    this.addSql("alter table `gpu_lease` add index `gpu_lease_cluster_index`(`cluster`);");
    this.addSql("alter table `gpu_lease` add index `gpu_lease_node_name_index`(`node_name`);");
    this.addSql("alter table `gpu_lease` add index `gpu_lease_requester_user_id_index`(`requester_user_id`);");
    this.addSql("alter table `gpu_lease` add index `gpu_lease_status_index`(`status`);");

    this.addSql(
      "create table `gpu_lease_audit_log` ("
      + "`id` int unsigned not null auto_increment primary key, "
      + "`lease_id` varchar(64) not null, "
      + "`cluster` varchar(128) not null, "
      + "`action` varchar(64) not null, "
      + "`actor_user_id` varchar(128) not null, "
      + "`actor_role` varchar(64) not null default 'user', "
      + "`details` text not null, "
      + "`created_at` DATETIME(6) not null"
      + ") default character set utf8mb4 engine = InnoDB;",
    );
    this.addSql("alter table `gpu_lease_audit_log` add index `gpu_lease_audit_log_lease_id_index`(`lease_id`);");
    this.addSql("alter table `gpu_lease_audit_log` add index `gpu_lease_audit_log_cluster_index`(`cluster`);");
    this.addSql("alter table `gpu_lease_audit_log` add index `gpu_lease_audit_log_created_at_index`(`created_at`);");
  }

  override async down(): Promise<void> {
    this.addSql("drop table if exists `gpu_lease_audit_log`;");
    this.addSql("drop table if exists `gpu_lease`;");
  }

}

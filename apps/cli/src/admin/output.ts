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

import { redactValue } from "src/admin/redact";
import { DryRunMultiStepPlan, DryRunRequestPlan, Money } from "src/admin/types";

export class ScowCliError extends Error {
  public readonly code: string;
  public readonly status?: number;
  public readonly details?: unknown;
  public readonly exitCode: number;

  constructor(options: {
    code: string;
    message: string;
    status?: number;
    details?: unknown;
    exitCode?: number;
  }) {
    super(options.message);
    this.name = "ScowCliError";
    this.code = options.code;
    this.status = options.status;
    this.details = options.details;
    this.exitCode = options.exitCode ?? 1;
  }
}

export interface TableColumn<T> {
  header: string;
  value: (row: T) => string;
}

export function formatMoney(money?: Money): string {
  if (!money) {
    return "-";
  }
  const sign = money.positive ? "" : "-";
  const frac = String(Math.abs(money.decimalPlace)).padStart(4, "0").slice(0, 2);
  return `${sign}${money.yuan}.${frac}`;
}

export function formatTable<T>(rows: T[], columns: TableColumn<T>[], emptyMessage = "No items found."): string {
  if (rows.length === 0) {
    return emptyMessage;
  }

  const matrix = rows.map((row) => columns.map((col) => col.value(row)));
  const widths = columns.map((col, idx) => {
    const maxDataWidth = matrix.reduce((acc, r) => Math.max(acc, r[idx].length), 0);
    return Math.max(col.header.length, maxDataWidth);
  });

  const headerLine = columns.map((col, idx) => col.header.padEnd(widths[idx])).join("  ");
  const separatorLine = widths.map((w) => "-".repeat(w)).join("  ");
  const bodyLines = matrix.map((r) => r.map((cell, idx) => cell.padEnd(widths[idx])).join("  "));

  return [headerLine, separatorLine, ...bodyLines].join("\n");
}

export function formatDryRunHuman(plan: DryRunRequestPlan | DryRunMultiStepPlan): string {
  if ("steps" in plan) {
    const lines = ["[DRY-RUN] Planned requests (no network writes sent):"];
    plan.steps.forEach((step, idx) => {
      lines.push(`  Step ${idx + 1}: ${step.step}`);
      lines.push(`    ${step.method} ${step.url}`);
      if (Object.keys(step.headers).length > 0) {
        lines.push(`    Headers: ${JSON.stringify(step.headers)}`);
      }
      if (step.body !== undefined) {
        lines.push(`    Body: ${JSON.stringify(step.body)}`);
      }
    });
    return lines.join("\n");
  }

  const lines = [
    "[DRY-RUN] Planned request (no network write sent):",
    `  ${plan.method} ${plan.url}`,
  ];
  if (Object.keys(plan.headers).length > 0) {
    lines.push(`  Headers: ${JSON.stringify(plan.headers)}`);
  }
  if (plan.body !== undefined) {
    lines.push(`  Body: ${JSON.stringify(plan.body)}`);
  }
  if (plan.note) {
    lines.push(`  Note: ${plan.note}`);
  }
  return lines.join("\n");
}

export function writeStdout(text: string): void {
  process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
}

export function writeStderr(text: string): void {
  process.stderr.write(text.endsWith("\n") ? text : `${text}\n`);
}

export function outputData<T>(json: boolean, data: T, renderHuman: (value: T) => string): void {
  if (json) {
    writeStdout(JSON.stringify(data, null, 2));
  } else {
    writeStdout(renderHuman(data));
  }
}

export function outputError(json: boolean, err: unknown): number {
  let code = "UNKNOWN_ERROR";
  let message = "An unexpected error occurred.";
  let status: number | undefined;
  let details: unknown;
  let exitCode = 1;

  if (err instanceof ScowCliError) {
    code = err.code;
    message = err.message;
    status = err.status;
    details = err.details !== undefined ? redactValue(err.details) : undefined;
    exitCode = err.exitCode;
  } else if (err instanceof Error) {
    message = err.message;
  } else if (typeof err === "string") {
    message = err;
  }

  if (json) {
    const payload: Record<string, unknown> = {
      ok: false,
      error: {
        code,
        message,
        ...(status !== undefined ? { status } : {}),
        ...(details !== undefined ? { details } : {}),
      },
    };
    writeStderr(JSON.stringify(payload, null, 2));
  } else {
    const statusSuffix = status !== undefined ? ` (HTTP ${status})` : "";
    writeStderr(`Error [${code}]${statusSuffix}: ${message}`);
  }

  return exitCode;
}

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

import fs from "fs";
import os from "os";
import path from "path";
import { AdminConfigFile, AdminGlobalOptions, ResolvedAdminContext } from "src/admin/types";

export const DEFAULT_QUOTA_PATH = "/quota-admin";

export function getDefaultConfigPath(): string {
  return path.join(os.homedir(), ".config", "scow-admin", "config.json");
}

export function resolveConfigPath(overridePath?: string): string {
  const candidate = overridePath || process.env.SCOW_CONFIG_PATH || getDefaultConfigPath();
  if (candidate.startsWith("~/")) {
    return path.join(os.homedir(), candidate.slice(2));
  }
  return path.resolve(candidate);
}

export function normalizeBaseUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  // Validate URL format
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Invalid base URL protocol "${parsed.protocol}". Expected http: or https:`);
  }
  return trimmed;
}

export function resolveQuotaBase(baseUrl: string, quotaPath: string): string {
  const trimmed = quotaPath.trim();
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return normalizeBaseUrl(trimmed);
  }
  const cleanPath = trimmed.replace(/^\/+/, "").replace(/\/+$/, "");
  return cleanPath ? `${normalizeBaseUrl(baseUrl)}/${cleanPath}` : normalizeBaseUrl(baseUrl);
}

export function readConfigFile(configPath: string): AdminConfigFile {
  if (!fs.existsSync(configPath)) {
    return {};
  }
  const raw = fs.readFileSync(configPath, "utf-8").trim();
  if (!raw) {
    return {};
  }
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Invalid config file format at ${configPath}`);
  }
  return parsed as AdminConfigFile;
}

export function writeConfigFile(configPath: string, data: AdminConfigFile): void {
  const dir = path.dirname(configPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // Ignore chmod failures on filesystems that don't support POSIX permissions
  }

  const content = JSON.stringify(data, null, 2) + "\n";
  fs.writeFileSync(configPath, content, { encoding: "utf-8", mode: 0o600 });
  try {
    fs.chmodSync(configPath, 0o600);
  } catch {
    // Ignore chmod failures on filesystems that don't support POSIX permissions
  }
}

export function clearAuthFromConfigFile(configPath: string): boolean {
  if (!fs.existsSync(configPath)) {
    return false;
  }
  const current = readConfigFile(configPath);
  delete current.token;
  delete current.username;
  if (Object.keys(current).length === 0) {
    fs.unlinkSync(configPath);
  } else {
    writeConfigFile(configPath, current);
  }
  return true;
}

export function resolveContext(opts: AdminGlobalOptions): ResolvedAdminContext {
  const configPath = resolveConfigPath(opts.adminConfig);
  const fileConfig = readConfigFile(configPath);

  const rawBaseUrl = opts.url || process.env.SCOW_URL || fileConfig.baseUrl;
  const baseUrl = rawBaseUrl ? normalizeBaseUrl(rawBaseUrl) : undefined;
  const username = process.env.SCOW_USERNAME || fileConfig.username;
  const token = opts.token || process.env.SCOW_TOKEN || fileConfig.token;
  const quotaPath = opts.quotaPath || process.env.SCOW_QUOTA_PATH || fileConfig.quotaPath || DEFAULT_QUOTA_PATH;

  return {
    baseUrl,
    username,
    token,
    quotaPath,
    configPath,
    json: Boolean(opts.json),
    dryRun: Boolean(opts.dryRun),
  };
}

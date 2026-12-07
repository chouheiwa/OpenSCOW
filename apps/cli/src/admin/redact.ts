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

export const REDACTED = "<REDACTED>";

const SENSITIVE_KEY_PATTERN = new RegExp(
  "^(password|newpassword|oldpassword|token|cookie|set-cookie|authorization|secret|otpcode|scow_user)$",
  "i",
);

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key.trim());
}

export function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const sanitized: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (isSensitiveKey(k)) {
      if (k.toLowerCase() === "cookie" && v.includes("SCOW_USER=")) {
        sanitized[k] = v.replace(/(SCOW_USER=)[^;]+/gi, `$1${REDACTED}`);
      } else {
        sanitized[k] = REDACTED;
      }
    } else {
      sanitized[k] = v;
    }
  }
  return sanitized;
}

export function redactUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (isSensitiveKey(key)) {
        parsed.searchParams.set(key, REDACTED);
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl.replace(/([?&](?:token|password|secret)=)[^&]+/gi, `$1${REDACTED}`);
  }
}

export function redactValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = isSensitiveKey(k) ? REDACTED : redactValue(v);
    }
    return out;
  }
  return value;
}

export function redactFormEntries(entries: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(entries)) {
    out[k] = isSensitiveKey(k) ? REDACTED : v;
  }
  return out;
}

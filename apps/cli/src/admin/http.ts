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

import fetch, { Response } from "node-fetch-commonjs";
import { ScowCliError } from "src/admin/output";
import { redactHeaders, redactUrl, redactValue } from "src/admin/redact";
import { DryRunRequestPlan, ResolvedAdminContext } from "src/admin/types";

export interface RequestOptions {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  requireAuth?: boolean;
  extraHeaders?: Record<string, string>;
}

export function buildUrlWithQuery(
  rawUrl: string,
  query?: Record<string, string | number | boolean | undefined>,
): string {
  if (!query) {
    return rawUrl;
  }
  const url = new URL(rawUrl);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

export function requireBaseUrl(ctx: ResolvedAdminContext): string {
  if (!ctx.baseUrl) {
    throw new ScowCliError({
      code: "MISSING_BASE_URL",
      message: "OpenSCOW base URL is not configured. Run 'auth login --url <baseUrl>' or set SCOW_URL / --url.",
      exitCode: 2,
    });
  }
  return ctx.baseUrl;
}

export function requireAuthToken(ctx: ResolvedAdminContext): string {
  if (!ctx.token) {
    throw new ScowCliError({
      code: "NOT_AUTHENTICATED",
      message: "Not authenticated. Run 'auth login' or set SCOW_TOKEN / --token.",
      exitCode: 2,
    });
  }
  return ctx.token;
}

export function buildAuthHeaders(ctx: ResolvedAdminContext, includeJsonContentType: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (includeJsonContentType) {
    headers["Content-Type"] = "application/json";
  }
  if (ctx.token) {
    headers.Cookie = `SCOW_USER=${ctx.token}`;
  }
  return headers;
}

export function buildDryRunPlan(
  method: string,
  url: string,
  headers: Record<string, string>,
  body?: unknown,
  note?: string,
): DryRunRequestPlan {
  return {
    dryRun: true,
    method,
    url: redactUrl(url),
    headers: redactHeaders(headers),
    ...(body !== undefined ? { body: redactValue(body) } : {}),
    ...(note ? { note } : {}),
  };
}

async function parseResponseBody(res: Response): Promise<unknown> {
  if (res.status === 204 || res.status === 205) {
    return null;
  }
  const text = await res.text();
  if (!text.trim()) {
    return null;
  }
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function extractErrorMessage(status: number, body: unknown, method: string, safeUrl: string): {
  code: string;
  message: string;
  details?: unknown;
} {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const obj = body as Record<string, unknown>;
    const bodyCode = typeof obj.code === "string" ? obj.code : undefined;
    const bodyMessage =
      typeof obj.message === "string"
        ? obj.message
        : typeof obj.error === "string"
          ? obj.error
          : undefined;
    if (bodyCode || bodyMessage) {
      return {
        code: bodyCode ?? `HTTP_${status}`,
        message: bodyMessage ?? `Request ${method} ${safeUrl} failed with status ${status}`,
        details: obj,
      };
    }
  }

  if (status === 401) {
    return {
      code: "UNAUTHORIZED",
      message: "Authentication failed or session expired. Please run 'auth login' again.",
    };
  }
  if (status === 403) {
    return {
      code: "FORBIDDEN",
      message: `Permission denied for ${method} ${safeUrl}.`,
    };
  }
  if (status === 404) {
    return {
      code: "NOT_FOUND",
      message: `Resource not found at ${method} ${safeUrl}.`,
    };
  }
  if (status === 409) {
    return {
      code: "CONFLICT",
      message: `Resource conflict on ${method} ${safeUrl}.`,
    };
  }

  const textHint = typeof body === "string" && body.trim()
    ? `: ${body.trim().slice(0, 200)}`
    : "";

  return {
    code: `HTTP_${status}`,
    message: `Request ${method} ${safeUrl} failed with status ${status}${textHint}`,
  };
}

export async function apiRequest<T>(ctx: ResolvedAdminContext, options: RequestOptions): Promise<T> {
  const requireAuth = options.requireAuth ?? true;
  if (requireAuth) {
    requireAuthToken(ctx);
  }

  const fullUrl = buildUrlWithQuery(options.url, options.query);
  const safeUrl = redactUrl(fullUrl);
  const hasBody = options.body !== undefined;
  const headers: Record<string, string> = {
    ...buildAuthHeaders(ctx, hasBody),
    ...options.extraHeaders,
  };

  let res: Response;
  try {
    res = await fetch(fullUrl, {
      method: options.method,
      headers,
      body: hasBody ? JSON.stringify(options.body) : undefined,
      redirect: "manual",
    });
  } catch (err) {
    throw new ScowCliError({
      code: "NETWORK_ERROR",
      message: `Network error calling ${options.method} ${safeUrl}: `
        + `${err instanceof Error ? err.message : String(err)}`,
    });
  }

  // OpenSCOW API routes may return 3xx redirect to auth page when unauthenticated
  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get("location") ?? "";
    throw new ScowCliError({
      code: "UNAUTHORIZED",
      status: res.status,
      message: `Received unexpected redirect (${res.status}) from ${safeUrl} `
        + `(Location: ${redactUrl(location)}). Session may have expired.`,
    });
  }

  const parsed = await parseResponseBody(res);

  if (!res.ok) {
    const extracted = extractErrorMessage(res.status, parsed, options.method, safeUrl);
    throw new ScowCliError({
      code: extracted.code,
      status: res.status,
      message: extracted.message,
      details: extracted.details,
    });
  }

  return parsed as T;
}

export function extractScowCookie(setCookieHeaders: string[]): string | undefined {
  for (const header of setCookieHeaders) {
    const match = /(?:^|;\s*)SCOW_USER=([^;\s]+)/i.exec(header);
    if (match?.[1]) {
      return decodeURIComponent(match[1]);
    }
  }
  return undefined;
}

export async function performLogin(
  baseUrl: string,
  username: string,
  password: string,
  otpCode?: string,
): Promise<{ token: string }> {
  const authUrl = `${baseUrl}/auth/public/auth`;
  const callbackUrl = `${baseUrl}/mis/api/auth/callback`;

  const formParams = new URLSearchParams({
    username,
    password,
    code: "",
    token: "",
    callbackUrl,
  });
  if (otpCode !== undefined) {
    formParams.set("otpCode", otpCode);
  }

  let authRes: Response;
  try {
    authRes = await fetch(authUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: formParams.toString(),
      redirect: "manual",
    });
  } catch (err) {
    throw new ScowCliError({
      code: "NETWORK_ERROR",
      message: `Failed to connect to auth endpoint ${authUrl}: ${err instanceof Error ? err.message : String(err)}`,
    });
  }

  if (authRes.status < 300 || authRes.status >= 400) {
    throw new ScowCliError({
      code: "AUTH_FAILED",
      status: authRes.status,
      message: "Login failed: invalid credentials, OTP/captcha required, or auth service rejected the request.",
    });
  }

  const location = authRes.headers.get("location");
  if (!location) {
    throw new ScowCliError({
      code: "AUTH_FAILED",
      status: authRes.status,
      message: "Login failed: auth redirect response missing Location header.",
    });
  }

  const resolvedLocation = new URL(location, baseUrl);
  const locationToken = resolvedLocation.searchParams.get("token") ?? undefined;

  let callbackRes: Response;
  try {
    callbackRes = await fetch(resolvedLocation.toString(), {
      method: "GET",
      redirect: "manual",
    });
  } catch (err) {
    throw new ScowCliError({
      code: "NETWORK_ERROR",
      message: `Failed to follow auth callback ${redactUrl(resolvedLocation.toString())}: ${
        err instanceof Error ? err.message : String(err)
      }`,
    });
  }

  if (callbackRes.status === 401 || callbackRes.status === 403 || callbackRes.status >= 500) {
    throw new ScowCliError({
      code: "AUTH_CALLBACK_FAILED",
      status: callbackRes.status,
      message: `Auth callback rejected token with status ${callbackRes.status}.`,
    });
  }

  const callbackLocation = callbackRes.headers.get("location") ?? "";
  if (callbackLocation.includes("/auth/public/auth")) {
    throw new ScowCliError({
      code: "AUTH_CALLBACK_FAILED",
      status: callbackRes.status,
      message: "Auth callback redirected back to login page; token validation failed.",
    });
  }

  const rawHeaders = callbackRes.headers.raw();
  const setCookies = rawHeaders["set-cookie"] ?? [];
  const cookieToken = extractScowCookie(setCookies);
  const finalToken = cookieToken || locationToken;

  if (!finalToken) {
    throw new ScowCliError({
      code: "AUTH_TOKEN_MISSING",
      message: "Login succeeded redirect, but neither SCOW_USER cookie nor callback token was returned.",
    });
  }

  return { token: finalToken };
}

export interface EndpointHealthResult {
  status: "ok" | "error" | "skipped";
  url: string;
  httpStatus?: number;
  latencyMs?: number;
  reason?: string;
}

export async function checkEndpointHealth(
  url: string,
  options?: {
    headers?: Record<string, string>;
    expectExact200?: boolean;
  },
): Promise<EndpointHealthResult> {
  const safeUrl = redactUrl(url);
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: options?.headers,
      redirect: "manual",
    });
    const latencyMs = Date.now() - started;
    const isOk = options?.expectExact200
      ? res.status === 200
      : res.status >= 200 && res.status < 500;

    return {
      status: isOk ? "ok" : "error",
      url: safeUrl,
      httpStatus: res.status,
      latencyMs,
      ...(isOk ? {} : { reason: `Unexpected HTTP status ${res.status}` }),
    };
  } catch (err) {
    return {
      status: "error",
      url: safeUrl,
      latencyMs: Date.now() - started,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

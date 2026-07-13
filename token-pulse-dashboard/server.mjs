import { createReadStream, existsSync, readFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import {
  LoginLimiter,
  SESSION_COOKIE,
  clearSessionCookie,
  createSessionCookie,
  deriveSessionToken,
  parseCookies,
  safeEqual,
  sanitizeReturnTo,
} from "./lib/auth.mjs";
import { StaleCache } from "./lib/cache.mjs";
import { ConnectionStore, maskApiKey, publicConnection, validateConnectionInput } from "./lib/connections.mjs";
import { createDemoHourlyRecords, createDemoRecords } from "./lib/demo.mjs";
import { mergeDashboardResults } from "./lib/multi-usage.mjs";
import { normalizeUsagePage } from "./lib/normalizer.mjs";
import {
  bucketWidthFor,
  parseRange,
  resolveExplicitDateRange,
  resolveUsageRange,
} from "./lib/range.mjs";
import { adaptTokenProUsage } from "./lib/tokenpro.mjs";
import { aggregateUsage } from "./lib/usage.mjs";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)));

function loadLocalEnvironment(filePath = join(root, ".env.local")) {
  if (!existsSync(filePath)) return;
  for (const rawLine of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadLocalEnvironment();

const appDirectory = process.env.NODE_ENV === "production" && existsSync(join(root, "dist")) ? join(root, "dist") : join(root, "app");
const port = Number(process.env.PORT ?? 4173);
const host = process.env.HOST?.trim() || "127.0.0.1";
const accessPassword = process.env.DASHBOARD_ACCESS_PASSWORD?.trim() || "";
const loopbackHosts = new Set(["127.0.0.1", "localhost", "::1"]);
if (!loopbackHosts.has(host) && !accessPassword) {
  throw new Error("非本机监听必须配置 DASHBOARD_ACCESS_PASSWORD");
}
const sessionToken = accessPassword ? deriveSessionToken(accessPassword) : "";
const loginLimiter = new LoginLimiter();
const cache = new StaleCache(60_000, 15 * 60_000);
const connectionStore = new ConnectionStore(join(root, ".usage-connections.json"));
const connectionStatuses = new Map();

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

class ApiError extends Error {
  constructor(message, status, code, retryable = false) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

function sendJson(response, status, body, extraHeaders = {}) {
  response.writeHead(status, {
    "Content-Type": MIME[".json"],
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    ...extraHeaders,
  });
  response.end(JSON.stringify(body));
}

function sendRedirect(response, location) {
  response.writeHead(302, {
    Location: location,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  });
  response.end();
}

function asApiError(error, fallbackMessage = "服务器内部错误") {
  if (error instanceof ApiError) return error;
  if (error?.status && error?.code) {
    return new ApiError(error.message || fallbackMessage, error.status, error.code, false);
  }
  return new ApiError(fallbackMessage, 500, "internal_error", true);
}

async function readJsonBody(request, maximumBytes = 32_768) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maximumBytes) throw new ApiError("请求内容过大", 413, "payload_too_large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new ApiError("请求内容必须是有效 JSON", 400, "invalid_json");
  }
}

function clientKey(request) {
  return request.socket.remoteAddress || "unknown";
}

function isAuthenticated(request) {
  if (!accessPassword) return true;
  const cookie = parseCookies(request.headers.cookie)[SESSION_COOKIE];
  return safeEqual(cookie, sessionToken);
}

async function handleLogin(request, response) {
  const key = clientKey(request);
  const current = loginLimiter.status(key);
  if (current.blocked) {
    return sendJson(response, 429, {
      error: { code: "login_rate_limited", message: "登录尝试过多，请稍后重试", retryable: true },
    }, { "Retry-After": String(current.retryAfterSeconds) });
  }

  const input = await readJsonBody(request, 4_096);
  if (!accessPassword || !safeEqual(input.password, accessPassword)) {
    const failure = loginLimiter.recordFailure(key);
    const status = failure.blocked ? 429 : 401;
    return sendJson(response, status, {
      error: {
        code: failure.blocked ? "login_rate_limited" : "invalid_password",
        message: failure.blocked ? "登录尝试过多，请稍后重试" : "访问密码不正确",
        retryable: !failure.blocked,
      },
    }, failure.blocked ? { "Retry-After": String(failure.retryAfterSeconds) } : {});
  }

  loginLimiter.clear(key);
  const returnTo = sanitizeReturnTo(input.returnTo);
  return sendJson(response, 200, { ok: true, returnTo }, {
    "Set-Cookie": createSessionCookie(sessionToken),
  });
}

function handleLogout(response) {
  sendJson(response, 200, { ok: true }, { "Set-Cookie": clearSessionCookie() });
}

function parseUsageQuery(url) {
  const timeZone = process.env.USAGE_TIMEZONE ?? "Asia/Shanghai";
  const namedRange = url.searchParams.get("range");
  const legacyDays = url.searchParams.get("days");
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const rawStart = url.searchParams.get("start");
  const rawEnd = url.searchParams.get("end");
  const explicit = namedRange == null
    && legacyDays == null
    && datePattern.test(rawStart ?? "")
    && datePattern.test(rawEnd ?? "");
  const resolved = explicit
    ? resolveExplicitDateRange({ start: rawStart, end: rawEnd, timeZone })
    : resolveUsageRange({ range: parseRange(namedRange, legacyDays), timeZone });
  if (resolved.days < 1 || resolved.days > 180) {
    throw new ApiError("日期范围必须在 1 到 180 天之间", 400, "invalid_range");
  }
  const rawModel = url.searchParams.get("model");
  const rawConnection = url.searchParams.get("connection");
  return {
    ...resolved,
    timeZone,
    model: rawModel && rawModel !== "all" ? rawModel.slice(0, 100) : undefined,
    connection: rawConnection && rawConnection !== "all" ? rawConnection.slice(0, 100) : undefined,
    force: url.searchParams.get("force") === "1",
  };
}

async function fetchUsageRecords(query, connection) {
  const baseUrl = connection.baseUrl.replace(/\/$/, "");
  const apiKey = connection.apiKey;
  const path = connection.usagePath ?? "/v1/organization/usage/completions";
  if (!baseUrl || !apiKey) throw new ApiError("Usage API 尚未配置", 503, "invalid_config");

  const records = [];
  let cursor = null;
  let pageCount = 0;
  do {
    const upstreamUrl = new URL(`${baseUrl}${path}`);
    upstreamUrl.searchParams.set("start_time", String(query.startEpoch));
    upstreamUrl.searchParams.set("end_time", String(query.endEpoch));
    upstreamUrl.searchParams.set("bucket_width", bucketWidthFor(query.granularity));
    upstreamUrl.searchParams.set("limit", query.granularity === "hour" ? "24" : "31");
    for (const group of ["model", "project_id", "api_key_id"]) upstreamUrl.searchParams.append("group_by", group);
    if (cursor) upstreamUrl.searchParams.set("page", cursor);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    let upstream;
    try {
      upstream = await fetch(upstreamUrl, {
        headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
        signal: controller.signal,
      });
    } catch (error) {
      const timedOut = error?.name === "AbortError";
      throw new ApiError(timedOut ? "Usage API 请求超时" : "无法连接 Usage API", 503, timedOut ? "upstream_timeout" : "upstream_unavailable", true);
    } finally {
      clearTimeout(timeout);
    }

    if (!upstream.ok) {
      const retryable = upstream.status === 429 || upstream.status >= 500;
      const message = upstream.status === 401 || upstream.status === 403
        ? "Usage API 凭据无效或权限不足"
        : upstream.status === 429
          ? "Usage API 请求过于频繁"
          : "Usage API 返回错误";
      throw new ApiError(message, upstream.status, `upstream_${upstream.status}`, retryable);
    }

    const page = await upstream.json();
    records.push(...normalizeUsagePage(page));
    cursor = page.next_page ?? null;
    pageCount += 1;
  } while (cursor && pageCount < 20);
  return records;
}

async function fetchTokenProDashboard(query, budgetUsd, connection) {
  const baseUrl = connection.baseUrl.replace(/\/$/, "");
  const apiKey = connection.apiKey;
  if (!baseUrl || !apiKey) throw new ApiError("TokenPro Usage API 尚未配置", 503, "invalid_config");
  const upstreamUrl = new URL(`${baseUrl}/v1/usage`);
  upstreamUrl.searchParams.set("start_date", query.start);
  upstreamUrl.searchParams.set("end_date", query.end);
  upstreamUrl.searchParams.set("days", String(query.days));
  upstreamUrl.searchParams.set("timezone", query.timeZone);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  let upstream;
  try {
    upstream = await fetch(upstreamUrl, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal: controller.signal,
    });
  } catch (error) {
    const timedOut = error?.name === "AbortError";
    throw new ApiError(
      timedOut ? "TokenPro Usage API 请求超时" : "无法连接 TokenPro Usage API",
      503,
      timedOut ? "upstream_timeout" : "upstream_unavailable",
      true,
    );
  } finally {
    clearTimeout(timeout);
  }
  if (!upstream.ok) {
    const retryable = upstream.status === 429 || upstream.status >= 500;
    const message = upstream.status === 401 || upstream.status === 403
      ? "TokenPro API Key 无效或无权查询用量"
      : upstream.status === 429
        ? "TokenPro Usage API 请求过于频繁"
        : "TokenPro Usage API 返回错误";
    throw new ApiError(message, upstream.status, `upstream_${upstream.status}`, retryable);
  }
  const payload = await upstream.json();
  if (payload?.isValid === false) throw new ApiError("TokenPro API Key 无效", 401, "invalid_key");
  return adaptTokenProUsage(payload, {
    budgetUsd,
    periodDays: query.days,
    model: query.model,
    apiKey,
    connectionId: connection.id,
    connectionName: connection.name,
    granularity: query.granularity,
  });
}

function withConnectionAttribution(data, connection) {
  const keyLabel = maskApiKey(connection.apiKey);
  const primaryModel = data.models[0]?.label ?? "-";
  const lastDate = data.daily.at(-1)?.date;
  return {
    ...data,
    apiKeys: [{
      id: connection.id,
      label: `${connection.name} · ${keyLabel}`,
      connectionId: connection.id,
      adapter: connection.adapter,
      maskedKey: keyLabel,
      model: primaryModel,
      inputTokens: data.summary.inputTokens,
      outputTokens: data.summary.outputTokens,
      cachedInputTokens: data.summary.cachedInputTokens,
      totalTokens: data.summary.totalTokens,
      requestCount: data.summary.requestCount,
      estimatedCost: data.summary.estimatedCost,
      share: data.summary.totalTokens > 0 ? 1 : 0,
      lastActiveAt: lastDate ? `${lastDate}T23:59:59Z` : undefined,
    }],
  };
}

async function loadConnectionDashboard(connection, query, budgetUsd) {
  if (connection.adapter === "tokenpro") {
    return await fetchTokenProDashboard(query, budgetUsd, connection);
  }
  let records = await fetchUsageRecords(query, connection);
  if (query.model) records = records.filter((record) => record.model === query.model);
  return {
    data: withConnectionAttribution(aggregateUsage(records, budgetUsd, query.days, {
      granularity: query.granularity,
      timeZone: query.timeZone,
      startEpoch: query.startEpoch,
      endEpoch: query.endEpoch,
    }), connection),
    hourlyAvailable: query.granularity === "hour",
    warnings: [],
  };
}

async function settleConnections(connections, query, budgetUsd) {
  const settled = [];
  for (let index = 0; index < connections.length; index += 4) {
    const chunk = connections.slice(index, index + 4);
    settled.push(...await Promise.all(chunk.map(async (connection) => {
      try {
        const loaded = await loadConnectionDashboard(connection, query, budgetUsd);
        connectionStatuses.set(connection.id, "live");
        return { ok: true, connection, loaded };
      } catch (error) {
        connectionStatuses.set(connection.id, "error");
        return { ok: false, connection, error };
      }
    })));
  }
  return settled;
}

async function loadDashboardData(query, budgetUsd) {
  const allConnections = await connectionStore.all();
  if (!allConnections.length) {
    const records = query.granularity === "hour"
      ? createDemoHourlyRecords(query.startEpoch, query.endEpoch)
      : createDemoRecords(query.start, query.end);
    return {
      data: aggregateUsage(records, budgetUsd, query.days, {
        granularity: query.granularity,
        timeZone: query.timeZone,
        startEpoch: query.startEpoch,
        endEpoch: query.endEpoch,
      }),
      hourlyAvailable: query.granularity === "hour",
      warnings: ["当前展示确定性演示数据；添加 API 连接后切换到真实 Usage API。"],
      sourceLabel: "演示数据",
      mode: "demo",
      freshness: "live",
    };
  }

  const connections = query.connection
    ? allConnections.filter((connection) => connection.id === query.connection)
    : allConnections;
  if (!connections.length) throw new ApiError("所选 API 连接不存在", 404, "connection_not_found");

  const settled = await settleConnections(connections, query, budgetUsd);
  const successes = settled.filter((item) => item.ok).map((item) => ({
    data: item.loaded.data,
    hourlyAvailable: item.loaded.hourlyAvailable,
    warnings: item.loaded.warnings,
    connection: publicConnection(item.connection, "live"),
  }));
  const failures = settled.filter((item) => !item.ok);
  if (!successes.length) throw failures[0]?.error ?? new ApiError("所有 API 连接均不可用", 503, "all_connections_failed", true);

  const warnings = successes.flatMap((item) => item.warnings.map((warning) => `${item.connection.name}：${warning}`));
  warnings.push(...failures.map((item) => `${item.connection.name}：连接失败，当前未计入汇总。`));
  const hourlyAvailable = query.granularity === "hour"
    && successes.every((item) => item.hourlyAvailable);
  return {
    data: mergeDashboardResults(successes, budgetUsd, query.days, { hourlyAvailable }),
    hourlyAvailable,
    warnings,
    sourceLabel: query.connection ? successes[0].connection.name : `${successes.length} 个 API 连接`,
    mode: "live",
    freshness: failures.length ? "partial" : "live",
  };
}

async function handleUsage(response, url) {
  const query = parseUsageQuery(url);
  const key = JSON.stringify({
    range: query.range,
    start: query.start,
    end: query.end,
    granularity: query.granularity,
    timezone: query.timeZone,
    model: query.model,
    connection: query.connection,
  });
  const fresh = query.force ? undefined : cache.getFresh(key);
  if (fresh) return sendJson(response, 200, fresh);

  const budgetUsd = Number(process.env.MONTHLY_BUDGET_USD ?? 1000);
  try {
    const loaded = await loadDashboardData(query, budgetUsd);
    const payload = {
      data: loaded.data,
      meta: {
        mode: loaded.mode,
        freshness: loaded.freshness,
        updatedAt: new Date().toISOString(),
        range: query.range,
        granularity: query.granularity,
        hourlyAvailable: loaded.hourlyAvailable,
        timezone: query.timeZone,
        start: query.start,
        end: query.end,
        warnings: loaded.warnings,
        sourceLabel: loaded.sourceLabel,
      },
    };
    cache.set(key, payload);
    return sendJson(response, 200, payload);
  } catch (error) {
    const stale = cache.getStale(key);
    if (stale) {
      return sendJson(response, 200, {
        ...stale,
        meta: { ...stale.meta, freshness: "stale", warnings: [...stale.meta.warnings, "最新请求失败，当前保留上次成功数据。"] },
      });
    }
    const typed = asApiError(error, "Usage 数据加载失败");
    return sendJson(response, typed.status, { error: { code: typed.code, message: typed.message, retryable: typed.retryable } });
  }
}

function csvCell(value) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

async function handleExport(response, url) {
  const query = parseUsageQuery(url);
  const budgetUsd = Number(process.env.MONTHLY_BUDGET_USD ?? 1000);
  const loaded = await loadDashboardData(query, budgetUsd);
  const data = loaded.data;
  const view = url.searchParams.get("view");
  const rows = view === "api-keys" ? data.apiKeys : view === "models" ? data.models : data.projects;
  const lines = [
    ["名称", "主要模型", "输入Token", "输出Token", "总Token", "请求数", "成本"],
    ...rows.map((row) => [row.label, row.model, row.inputTokens, row.outputTokens, row.totalTokens, row.requestCount, row.estimatedCost]),
  ];
  const csv = `\uFEFF${lines.map((line) => line.map(csvCell).join(",")).join("\n")}`;
  response.writeHead(200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="token-pulse-${view || "overview"}.csv"`,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(csv);
}

async function validateNewConnection(input) {
  const validated = validateConnectionInput(input);
  const timeZone = process.env.USAGE_TIMEZONE ?? "Asia/Shanghai";
  const query = {
    ...resolveUsageRange({ range: "7", timeZone }),
    timeZone,
    model: undefined,
  };
  await loadConnectionDashboard({ id: "validation", ...validated }, query, Number(process.env.MONTHLY_BUDGET_USD ?? 1000));
  return validated;
}

async function handleConnectionsList(response) {
  const connections = await connectionStore.all();
  sendJson(response, 200, {
    connections: connections.map((connection) => publicConnection(connection, connectionStatuses.get(connection.id))),
  });
}

async function handleConnectionWrite(request, response, validateOnly = false) {
  const input = await readJsonBody(request);
  const validated = await validateNewConnection(input);
  if (validateOnly) return sendJson(response, 200, { ok: true, connection: publicConnection({ id: "validation", ...validated }, "live") });
  const connection = await connectionStore.add(validated);
  connectionStatuses.set(connection.id, "live");
  cache.clear();
  return sendJson(response, 201, { connection: publicConnection(connection, "live") });
}

async function handleConnectionDelete(response, id) {
  await connectionStore.delete(id);
  connectionStatuses.delete(id);
  cache.clear();
  sendJson(response, 200, { ok: true });
}

async function handleConnectionRename(request, response, id) {
  const input = await readJsonBody(request);
  const connection = await connectionStore.rename(id, input.name);
  cache.clear();
  sendJson(response, 200, {
    connection: publicConnection(connection, connectionStatuses.get(id)),
  });
}

async function serveStatic(response, pathname) {
  const requested = pathname === "/" ? "index.html" : pathname === "/login" ? "login.html" : decodeURIComponent(pathname.slice(1));
  const safePath = normalize(requested).replace(/^(\.\.[/\\])+/, "");
  let filePath = resolve(appDirectory, safePath);
  if (!filePath.startsWith(appDirectory)) return false;
  try {
    const fileStat = await stat(filePath);
    if (!fileStat.isFile()) return false;
  } catch {
    filePath = join(appDirectory, "index.html");
  }
  response.writeHead(200, {
    "Content-Type": MIME[extname(filePath)] ?? "application/octet-stream",
    "Cache-Control": process.env.NODE_ENV === "production" && extname(filePath) !== ".html" ? "public, max-age=3600" : "no-cache",
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  });
  createReadStream(filePath).pipe(response);
  return true;
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  try {
    if (request.method === "POST" && url.pathname === "/api/auth/login") return await handleLogin(request, response);
    if (request.method === "GET" && ["/login", "/login.js", "/login.css"].includes(url.pathname)) {
      if (isAuthenticated(request)) return sendRedirect(response, sanitizeReturnTo(url.searchParams.get("returnTo")));
      return await serveStatic(response, url.pathname);
    }
    if (!isAuthenticated(request)) {
      if (url.pathname.startsWith("/api/")) {
        return sendJson(response, 401, {
          error: { code: "authentication_required", message: "请先登录 Token Pulse", retryable: false },
        });
      }
      const returnTo = sanitizeReturnTo(`${url.pathname}${url.search}`);
      return sendRedirect(response, `/login?returnTo=${encodeURIComponent(returnTo)}`);
    }
    if (request.method === "POST" && url.pathname === "/api/auth/logout") return handleLogout(response);
    if (request.method === "GET" && url.pathname === "/api/health") {
      const connections = await connectionStore.all();
      return sendJson(response, 200, { ok: true, mode: connections.length ? "live" : "demo", connectionCount: connections.length });
    }
    if (request.method === "GET" && url.pathname === "/api/connections") return await handleConnectionsList(response);
    if (request.method === "POST" && url.pathname === "/api/connections/validate") return await handleConnectionWrite(request, response, true);
    if (request.method === "POST" && url.pathname === "/api/connections") return await handleConnectionWrite(request, response, false);
    if (request.method === "PATCH" && url.pathname.startsWith("/api/connections/")) {
      return await handleConnectionRename(request, response, decodeURIComponent(url.pathname.slice("/api/connections/".length)));
    }
    if (request.method === "DELETE" && url.pathname.startsWith("/api/connections/")) {
      return await handleConnectionDelete(response, decodeURIComponent(url.pathname.slice("/api/connections/".length)));
    }
    if (request.method === "GET" && url.pathname === "/api/usage") return await handleUsage(response, url);
    if (request.method === "GET" && url.pathname === "/api/export") return await handleExport(response, url);
    if (request.method === "GET" && await serveStatic(response, url.pathname)) return;
    sendJson(response, 404, { error: { code: "not_found", message: "资源不存在", retryable: false } });
  } catch (error) {
    const typed = asApiError(error);
    sendJson(response, typed.status, { error: { code: typed.code, message: typed.message, retryable: typed.retryable } });
  }
});

server.listen(port, host, () => {
  console.log(`Token Pulse running at http://${host}:${port}`);
  if (!loopbackHosts.has(host)) {
    const addresses = Object.values(networkInterfaces())
      .flat()
      .filter((address) => address?.family === "IPv4" && !address.internal)
      .map((address) => address.address);
    for (const address of [...new Set(addresses)]) console.log(`Token Pulse LAN: http://${address}:${port}`);
  }
});

process.on("SIGTERM", () => server.close());
process.on("SIGINT", () => server.close());

import {
  AUTO_REFRESH_INTERVALS,
  DEFAULT_AUTO_REFRESH_SECONDS,
  parseAutoRefreshSeconds,
  canRunAutoRefresh,
  remainingAutoRefreshSeconds,
  autoRefreshCountdownLabel,
} from "./auto-refresh.js";

const VIEWS = [
  { id: "overview", label: "运营概览", icon: "dashboard", group: "工作台" },
  { id: "models", label: "模型分析", icon: "chart", group: "工作台" },
  { id: "projects", label: "项目", icon: "folder", group: "归因" },
  { id: "api-keys", label: "API Keys", icon: "key", group: "归因" },
  { id: "budgets", label: "预算与告警", icon: "alert", group: "归因" },
];

const PAGE_COPY = {
  overview: ["运营概览", "先判断消耗健康度，再按模型或项目定位原因"],
  models: ["模型分析", "比较模型消耗、构成和时间变化"],
  projects: ["项目归因", "定位项目成本、主要模型和预算进度"],
  "api-keys": ["API Keys", "查看脱敏 Key 的消耗与最后活动"],
  budgets: ["预算与告警", "评估当前使用与月末预测"],
};

const RANGE_OPTIONS = [
  ["today", "今天"],
  ["yesterday", "昨天"],
  ["7", "过去 7 天"],
  ["30", "过去 30 天"],
  ["90", "过去 90 天"],
];
const VALID_RANGES = new Set(RANGE_OPTIONS.map(([value]) => value));

const ICONS = {
  dashboard: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
  chart: '<path d="M3 3v18h18"/><path d="m7 16 4-5 4 3 5-8"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  refresh: '<path d="M20 11a8.1 8.1 0 0 0-15.5-2M4 4v5h5"/><path d="M4 13a8.1 8.1 0 0 0 15.5 2M20 20v-5h-5"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  panel: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="8" y1="21" y2="17"/><line x1="16" x2="16" y1="21" y2="17"/><line x1="2" x2="22" y1="21" y2="21"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  sigma: '<path d="M18 7V4H6l6 8-6 8h12v-3"/>',
  dollar: '<circle cx="12" cy="12" r="10"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"/><path d="M12 18V6"/>',
  gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
  messages: '<path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z"/><path d="M8 8h8"/><path d="M8 12h6"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v5"/><path d="M14 11v5"/>',
  close: '<path d="m18 6-12 12"/><path d="m6 6 12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
};

const compact = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 });
const full = new Intl.NumberFormat("zh-CN");
const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const shortDate = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" });
const time = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" });
const AUTO_REFRESH_STORAGE_KEY = "token-pulse-auto-refresh-seconds";

function readAutoRefreshPreference() {
  try {
    return parseAutoRefreshSeconds(localStorage.getItem(AUTO_REFRESH_STORAGE_KEY));
  } catch {
    return DEFAULT_AUTO_REFRESH_SECONDS;
  }
}

function writeAutoRefreshPreference(seconds) {
  try {
    localStorage.setItem(AUTO_REFRESH_STORAGE_KEY, String(seconds));
  } catch {
    // Keep the selected value for the current page session when storage is unavailable.
  }
}

const state = {
  ...readUrlState(),
  payload: null,
  loading: true,
  refreshing: false,
  error: null,
  requestId: 0,
  connections: [],
  connectionsError: null,
  connectionModal: false,
  connectionSaving: false,
  connectionFormError: null,
  renameModal: false,
  renameConnectionId: null,
  renameSaving: false,
  renameError: null,
  autoRefreshSeconds: readAutoRefreshPreference(),
  autoRefreshTimer: null,
  nextRefreshAt: null,
  countdownTimer: null,
  refreshSource: "initial",
};

function countdownLabel(now = Date.now()) {
  return autoRefreshCountdownLabel({
    seconds: state.autoRefreshSeconds,
    hidden: document.hidden,
    loading: state.loading,
    refreshing: state.refreshing,
    nextRefreshAt: state.nextRefreshAt,
    now,
  });
}

function updateCountdownNode(now = Date.now()) {
  const node = document.querySelector(".auto-refresh-countdown");
  if (node) node.textContent = countdownLabel(now);
}

function icon(name, size = 17) {
  return `<svg class="icon" aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

async function apiFetch(input, init) {
  const response = await fetch(input, init);
  if (response.status === 401) {
    const returnTo = `${location.pathname}${location.search}`;
    location.assign(`/login?returnTo=${encodeURIComponent(returnTo)}`);
    throw new Error("登录状态已失效");
  }
  return response;
}

function formatTokens(value) {
  return compact.format(value);
}

function formatCurrency(value, incomplete = false) {
  return value == null ? "不可用" : `${currency.format(value)}${incomplete ? "+" : ""}`;
}

function formatPercent(value, digits = 0) {
  return value == null ? "不可用" : `${Number(value).toFixed(digits)}%`;
}

function readUrlState() {
  const params = new URLSearchParams(location.search);
  const view = VIEWS.some((item) => item.id === params.get("view")) ? params.get("view") : "overview";
  const rawRange = params.get("range");
  const legacyDays = params.get("days");
  const range = VALID_RANGES.has(rawRange)
    ? rawRange
    : ["7", "30", "90"].includes(legacyDays) ? legacyDays : "30";
  return {
    view,
    range,
    model: params.get("model") || "all",
    connection: params.get("connection") || "all",
  };
}

function writeUrlState() {
  const params = new URLSearchParams();
  if (state.view !== "overview") params.set("view", state.view);
  if (state.range !== "30") params.set("range", state.range);
  if (state.model !== "all") params.set("model", state.model);
  if (state.connection !== "all") params.set("connection", state.connection);
  history.replaceState(null, "", `${location.pathname}${params.size ? `?${params}` : ""}`);
}

function navMarkup(mobile = false) {
  let currentGroup = "";
  return VIEWS.map((item) => {
    const group = !mobile && item.group !== currentGroup ? `<div class="nav-group-label">${item.group}</div>` : "";
    currentGroup = item.group;
    return `${group}<button type="button" data-view="${item.id}" class="${state.view === item.id ? "active" : ""}" ${state.view === item.id ? 'aria-current="page"' : ""}>${icon(item.icon, mobile ? 15 : 17)}<span>${item.label}</span></button>`;
  }).join("");
}

function statusBadge(meta) {
  const stale = meta.freshness === "stale";
  const partial = meta.freshness === "partial";
  const label = stale ? "缓存数据" : partial ? "部分连接" : meta.mode === "demo" ? "演示数据" : "API 已连接";
  const tone = stale || partial ? "is-stale" : meta.mode === "demo" ? "is-demo" : "is-live";
  const iconName = stale || partial ? "alert" : meta.mode === "demo" ? "dashboard" : "activity";
  return `<span class="status-badge ${tone}">${icon(iconName, 13)}${label}</span>`;
}

function filterMarkup() {
  const models = state.payload?.data.availableModels ?? [];
  return `<div class="filter-bar" aria-label="看板筛选">
    <label class="select-control"><span class="sr-only">日期范围</span><select id="range-select" aria-label="日期范围">
      ${RANGE_OPTIONS.map(([value, label]) => `<option value="${value}" ${state.range === value ? "selected" : ""}>${label}</option>`).join("")}
    </select></label>
    <label class="select-control model-select"><span class="sr-only">模型</span><select id="model-select" aria-label="模型">
      <option value="all">全部模型</option>${models.map((model) => `<option value="${escapeHtml(model)}" ${state.model === model ? "selected" : ""}>${escapeHtml(model)}</option>`).join("")}
    </select></label>
    <label class="select-control connection-select"><span class="sr-only">API 连接</span><select id="connection-select" aria-label="API 连接">
      <option value="all">全部连接</option>${state.connections.map((connection) => `<option value="${escapeHtml(connection.id)}" ${state.connection === connection.id ? "selected" : ""}>${escapeHtml(connection.name)}</option>`).join("")}
    </select></label>
    <label class="auto-refresh-control"><span class="auto-refresh-countdown" role="timer">${countdownLabel()}</span><select id="auto-refresh-select" aria-label="自动刷新">
      ${AUTO_REFRESH_INTERVALS.map((seconds) => `<option value="${seconds}" ${state.autoRefreshSeconds === seconds ? "selected" : ""}>${seconds === 0 ? "关闭" : `${seconds} 秒`}</option>`).join("")}
    </select></label>
    <button class="icon-button" type="button" data-action="refresh" title="刷新数据" aria-label="刷新数据">${icon("refresh", 17)}</button>
    <button class="primary-button" type="button" data-action="export">${icon("download", 16)}<span>导出</span></button>
  </div>`;
}

function connectionDialogMarkup() {
  if (!state.connectionModal) return "";
  return `<div class="modal-backdrop" data-modal-backdrop>
    <section class="connection-dialog" role="dialog" aria-modal="true" aria-labelledby="connection-dialog-title" data-dialog-panel>
      <div class="dialog-header"><div><h2 id="connection-dialog-title">添加 API 连接</h2><p>验证成功后保存到本机服务端</p></div><button class="icon-button" type="button" data-action="close-connection-modal" aria-label="关闭">${icon("close", 18)}</button></div>
      <form id="connection-form">
        <label class="field"><span>连接名称</span><input name="name" required maxlength="60" placeholder="例如：生产环境" autocomplete="off"></label>
        <label class="field"><span>接口类型</span><select name="adapter" id="adapter-select"><option value="tokenpro">TokenPro（sub2）</option><option value="openai">OpenAI Usage 兼容接口</option></select></label>
        <label class="field"><span>服务地址</span><input name="baseUrl" required maxlength="500" inputmode="url" autocomplete="url"></label>
        <label class="field openai-only" hidden><span>Usage 路径</span><input name="usagePath" maxlength="300" value="/v1/organization/usage/completions" autocomplete="off"></label>
        <label class="field"><span>API Key</span><input name="apiKey" type="password" required maxlength="500" placeholder="sk-..." autocomplete="new-password" spellcheck="false"></label>
        ${state.connectionFormError ? `<div class="form-error" role="alert">${escapeHtml(state.connectionFormError)}</div>` : ""}
        <div class="dialog-actions"><button class="secondary-button" type="button" data-action="close-connection-modal">取消</button><button class="primary-button" type="submit" ${state.connectionSaving ? "disabled" : ""}>${state.connectionSaving ? "正在验证..." : `${icon("check", 16)}验证并添加`}</button></div>
      </form>
    </section>
  </div>`;
}

function renameDialogMarkup() {
  if (!state.renameModal) return "";
  const connection = state.connections.find((item) => item.id === state.renameConnectionId);
  if (!connection) return "";
  return `<div class="modal-backdrop" data-rename-backdrop>
    <section class="connection-dialog rename-dialog" role="dialog" aria-modal="true" aria-labelledby="rename-dialog-title">
      <div class="dialog-header"><div><h2 id="rename-dialog-title">修改连接名称</h2><p>只修改显示名称，不影响 API 配置</p></div><button class="icon-button" type="button" data-action="close-rename-modal" aria-label="关闭">${icon("close", 18)}</button></div>
      <form id="rename-connection-form">
        <label class="field"><span>连接名称</span><input name="name" required maxlength="60" value="${escapeHtml(connection.name)}" autocomplete="off"></label>
        ${state.renameError ? `<div class="form-error" role="alert">${escapeHtml(state.renameError)}</div>` : ""}
        <div class="dialog-actions"><button class="secondary-button" type="button" data-action="close-rename-modal">取消</button><button class="primary-button" type="submit" ${state.renameSaving ? "disabled" : ""}>${state.renameSaving ? "正在保存..." : `${icon("check", 16)}保存名称`}</button></div>
      </form>
    </section>
  </div>`;
}

function renderShell() {
  const [title, subtitle] = PAGE_COPY[state.view];
  const meta = state.payload?.meta;
  document.querySelector("#root").innerHTML = `<div class="app-shell">
    <aside class="sidebar" aria-label="主导航">
      <div class="brand-lockup"><span class="brand-mark">TP</span><span>Token Pulse</span></div>
      <nav class="sidebar-nav">${navMarkup()}</nav>
      ${meta ? `<div class="sidebar-status">${statusBadge(meta)}<div class="sidebar-session"><span>最后更新 ${time.format(new Date(meta.updatedAt))}</span><button class="logout-button" type="button" data-action="logout" title="退出登录" aria-label="退出登录">${icon("logout", 15)}</button></div></div>` : ""}
    </aside>
    <div class="mobile-nav-wrap">
      <div class="mobile-brand"><span class="brand-mark">TP</span><strong>Token Pulse</strong>${meta ? `${statusBadge(meta)}<button class="logout-button" type="button" data-action="logout" title="退出登录" aria-label="退出登录">${icon("logout", 15)}</button>` : ""}</div>
      <nav class="mobile-nav" aria-label="移动端主导航">${navMarkup(true)}</nav>
    </div>
    <main class="main-content">
      <header class="page-toolbar">
        <div class="page-heading"><div><h1>${title}</h1><p>${subtitle}</p></div></div>
        ${filterMarkup()}
      </header>
      ${meta?.warnings.length ? `<div class="data-notice" role="status">${icon("activity", 15)}<span>${escapeHtml(meta.warnings.join(" "))}</span>${statusBadge(meta)}</div>` : ""}
      <div id="content">${contentMarkup()}</div>
    </main>
  </div>${connectionDialogMarkup()}${renameDialogMarkup()}`;
  if (state.connectionModal) document.querySelector('#connection-form input[name="name"]')?.focus();
  if (state.renameModal) document.querySelector('#rename-connection-form input[name="name"]')?.focus();
}

function contentMarkup() {
  if (state.loading) return '<div class="loading-state" role="status"><span class="loading-bar"></span><p>正在汇总 Usage 数据…</p></div>';
  if (state.error && !state.payload) return `<div class="error-state" role="alert">${icon("alert", 30)}<h2>无法加载 Usage 数据</h2><p>${escapeHtml(state.error)}</p><button type="button" data-action="retry">重试</button></div>`;
  if (!state.payload) return "";
  if (state.view === "overview") return overviewMarkup(state.payload.data);
  return detailMarkup(state.view, state.payload.data, state.payload.meta);
}

function kpiMarkup(summary) {
  const items = [
    ["总 Token", formatTokens(summary.totalTokens), "较上期 +12.4%", "positive", "sigma"],
    ["本月成本", formatCurrency(summary.estimatedCost, summary.costIncomplete), summary.costIncomplete ? "部分连接未提供成本" : `预测 ${formatCurrency(summary.projectedCost)}`, "positive", "dollar"],
    ["预算使用", formatPercent(summary.budgetUsage), summary.projectedCost == null ? "成本数据不可用" : `按当前速率将达 ${formatPercent((summary.projectedCost / summary.budgetUsd) * 100)}`, "warning", "gauge"],
    ["请求数", formatTokens(summary.requestCount), `成功率 ${formatPercent(summary.successRate, 1)}`, "positive", "messages"],
  ];
  return `<section class="kpi-grid" aria-label="关键指标">${items.map(([label, value, detail, tone, iconName]) => `<article class="kpi"><div class="kpi-label"><span>${label}</span>${icon(iconName, 15)}</div><strong>${value}</strong><span class="kpi-detail ${tone}">${detail}</span></article>`).join("")}</section>`;
}

function modelKpiMarkup(summary) {
  const items = [
    ["总 Token", summary.totalTokens, "sigma"],
    ["输入 Token", summary.inputTokens, "activity"],
    ["输出 Token", summary.outputTokens, "chart"],
    ["缓存 Token", summary.cachedInputTokens, "panel"],
    ["请求数", summary.requestCount, "messages"],
  ];
  return `<section class="model-kpi-grid" aria-label="模型用量指标">${items.map(([label, value, iconName]) => `<article class="kpi"><div class="kpi-label"><span>${label}</span>${icon(iconName, 15)}</div><strong>${formatTokens(value)}</strong><span class="kpi-detail">${full.format(value ?? 0)}</span></article>`).join("")}</section>`;
}

function pathFor(values, width, height, top, bottom, sharedMax) {
  const max = Math.max(sharedMax, 1);
  const min = 0;
  const span = Math.max(1, max - min);
  return values.map((value, index) => {
    const x = values.length === 1 ? width / 2 : (index / (values.length - 1)) * width;
    const y = top + (1 - (value - min) / span) * (height - top - bottom);
    return `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
}

function trendMarkup({
  rows,
  granularity = "day",
  timeZone = "Asia/Shanghai",
  title = "每日 Token · 输入 / 输出",
  drill = true,
}) {
  const width = 700;
  const height = 238;
  const input = rows.map((item) => item.inputTokens);
  const output = rows.map((item) => item.outputTokens);
  const max = Math.max(...input, ...output, 1);
  const totalInput = input.reduce((sum, value) => sum + value, 0);
  const totalOutput = output.reduce((sum, value) => sum + value, 0);
  const ticks = [0, 0.33, 0.66, 1];
  const labelCount = Math.min(6, rows.length);
  const labelIndexes = [...new Set(Array.from({ length: labelCount }, (_, index) =>
    labelCount === 1 ? 0 : Math.round(index * (rows.length - 1) / (labelCount - 1)),
  ))];
  const hourlyLabel = new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone,
  });
  const fullHourlyLabel = new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone,
  });
  const labelFor = (item, detailed = false) => granularity === "hour"
    ? (detailed ? fullHourlyLabel : hourlyLabel).format(new Date(item.timestamp))
    : shortDate.format(new Date(`${item.date}T00:00:00Z`));
  const summary = `${title}。输入 Token ${full.format(totalInput)}，输出 Token ${full.format(totalOutput)}。`;
  const circles = rows.map((item, index) => {
    const x = rows.length === 1 ? width / 2 : (index / (rows.length - 1)) * width;
    const inputY = 12 + (1 - item.inputTokens / max) * 190;
    const outputY = 12 + (1 - item.outputTokens / max) * 190;
    const label = escapeHtml(labelFor(item, true));
    return `<circle class="focus-point input-point" tabindex="0" cx="${x.toFixed(1)}" cy="${inputY.toFixed(1)}" r="8"><title>${label} 输入 Token ${full.format(item.inputTokens)}</title></circle><circle class="focus-point output-point" tabindex="0" cx="${x.toFixed(1)}" cy="${outputY.toFixed(1)}" r="8"><title>${label} 输出 Token ${full.format(item.outputTokens)}</title></circle>`;
  }).join("");
  return `<section class="panel trend-panel" aria-labelledby="trend-title-${state.view}">
    <div class="panel-header"><div><h2 id="trend-title-${state.view}">${title}</h2><p>按${granularity === "hour" ? "小时" : "日"}聚合，关键值可通过键盘读取</p></div>${drill ? '<button class="text-button" type="button" data-view="models">进入趋势分析 <span aria-hidden="true">→</span></button>' : ""}</div>
    <p class="sr-only">${summary}</p>
    <div class="chart-area" role="img" aria-label="${summary}">${rows.length ? `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none"><title>${summary}</title>${ticks.map((tick) => `<line x1="0" y1="${12 + tick * 190}" x2="${width}" y2="${12 + tick * 190}" class="grid-line"/>`).join("")}<path d="${pathFor(input, width, height, 12, 36, max)}" class="trend-line input-line"/><path d="${pathFor(output, width, height, 12, 36, max)}" class="trend-line output-line"/>${circles}${labelIndexes.map((rowIndex, labelIndex) => { const x = rows.length === 1 ? width / 2 : (rowIndex / (rows.length - 1)) * width; return `<text x="${x.toFixed(1)}" y="230" text-anchor="${labelIndex === 0 ? "start" : labelIndex === labelIndexes.length - 1 ? "end" : "middle"}">${escapeHtml(labelFor(rows[rowIndex]))}</text>`; }).join("")}</svg>` : '<div class="empty-chart">当前范围没有趋势数据</div>'}</div>
    <div class="chart-legend" aria-hidden="true"><span class="legend-item input">输入 Token ${formatTokens(totalInput)}</span><span class="legend-item output">输出 Token ${formatTokens(totalOutput)}</span></div>
  </section>`;
}

function rankingMarkup(models, drill = true) {
  const max = Math.max(...models.map((model) => model.totalTokens), 1);
  const colors = ["#1769e0", "#2e9a72", "#df5057", "#7f8b9d"];
  return `<section class="panel ranking-panel" aria-labelledby="ranking-title"><div class="panel-header compact"><div><h2 id="ranking-title">模型消耗排行</h2><p>总 Token 与当前范围占比</p></div>${drill ? '<button class="text-button" type="button" data-view="models">查看全部 <span aria-hidden="true">→</span></button>' : ""}</div><ol class="ranking-list">${models.slice(0, 4).map((model, index) => `<li><div class="ranking-meta"><strong>${escapeHtml(model.label)}</strong><span>${formatTokens(model.totalTokens)} · ${formatPercent(model.share * 100)}</span></div><div class="ranking-track" aria-hidden="true"><i style="width:${(model.totalTokens / max) * 100}%;background:${colors[index]}"></i></div></li>`).join("")}</ol></section>`;
}

function modelTableMarkup(models, costIncomplete) {
  return `<section class="table-panel model-table-panel" aria-labelledby="model-detail-title"><div class="panel-header table-title-row"><div><h2 id="model-detail-title">模型用量明细</h2><p>按总 Token 从高到低排列</p></div></div><div class="table-scroll"><table class="model-detail-table"><thead><tr><th>模型</th><th>总 Token</th><th>输入</th><th>输出</th><th>请求</th><th>成本</th><th>占比</th></tr></thead><tbody>${models.map((model) => `<tr><td><strong>${escapeHtml(model.label)}</strong></td><td>${formatTokens(model.totalTokens)}</td><td>${formatTokens(model.inputTokens)}</td><td>${formatTokens(model.outputTokens)}</td><td>${formatTokens(model.requestCount)}</td><td>${formatCurrency(model.estimatedCost, costIncomplete || model.costIncomplete)}</td><td>${formatPercent(model.share * 100, 1)}</td></tr>`).join("")}</tbody></table></div></section>`;
}

function attributionMarkup(rows, kind, drill = true) {
  const projects = kind === "projects";
  return `<section class="table-panel" aria-labelledby="${kind}-title"><div class="panel-header table-title-row"><div><h2 id="${kind}-title">${projects ? "项目归因" : "API Key 归因"}</h2><p>${projects ? "按项目定位成本与主要模型" : "Key 标识已脱敏"}</p></div>${drill ? `<button class="text-button" type="button" data-view="${kind}">进入${projects ? "项目" : "API Key"}分析 <span aria-hidden="true">→</span></button>` : ""}</div><div class="table-scroll"><table><thead><tr><th>${projects ? "项目" : "API Key"}</th><th>主要模型</th><th>Token</th><th>成本</th><th>${projects ? "预算" : "最后活动"}</th></tr></thead><tbody>${rows.slice(0, 6).map((row) => `<tr><td><strong>${escapeHtml(row.label)}</strong></td><td>${escapeHtml(row.model ?? "-")}</td><td>${formatTokens(row.totalTokens)}</td><td>${formatCurrency(row.estimatedCost, row.costIncomplete)}</td><td>${projects ? `<div class="budget-cell"><div class="budget-track" aria-hidden="true"><i style="width:${row.budgetUsage ?? 0}%"></i></div><span>${formatPercent(row.budgetUsage)}</span></div>` : row.lastActiveAt ? shortDate.format(new Date(`${row.lastActiveAt.slice(0, 10)}T00:00:00`)) : "-"}</td></tr>`).join("")}</tbody></table></div></section>`;
}

function connectionManagerMarkup() {
  const statusLabel = { live: "已连接", error: "连接异常", configured: "等待验证" };
  return `<section class="table-panel connection-manager" aria-labelledby="connection-manager-title">
    <div class="panel-header table-title-row"><div><h2 id="connection-manager-title">API 连接</h2><p>完整 Key 仅保存在本机服务端</p></div><button class="primary-button" type="button" data-action="open-connection-modal">${icon("plus", 16)}<span>添加连接</span></button></div>
    ${state.connectionsError ? `<div class="inline-error" role="alert">${escapeHtml(state.connectionsError)}</div>` : ""}
    ${state.connections.length ? `<div class="table-scroll"><table class="connections-table"><thead><tr><th>连接</th><th>接口类型</th><th>服务地址</th><th>状态</th><th>操作</th></tr></thead><tbody>${state.connections.map((connection) => `<tr>
      <td data-label="连接"><strong>${escapeHtml(connection.name)}</strong><span class="cell-note">${escapeHtml(connection.maskedKey)}${connection.source === "environment" ? " · 环境变量" : ""}</span></td>
      <td data-label="接口类型">${connection.adapter === "tokenpro" ? "TokenPro" : "OpenAI 兼容"}</td>
      <td data-label="服务地址" class="address-cell" title="${escapeHtml(connection.baseUrl)}">${escapeHtml(connection.baseUrl)}</td>
      <td data-label="状态"><span class="connection-status is-${escapeHtml(connection.status)}"><i aria-hidden="true"></i>${statusLabel[connection.status] ?? "等待验证"}</span></td>
      <td data-label="操作"><div class="row-actions"><button class="icon-button" type="button" data-action="open-rename-modal" data-connection-id="${escapeHtml(connection.id)}" ${connection.readOnly ? "disabled" : ""} title="${connection.readOnly ? "环境变量连接不能重命名" : "编辑名称"}" aria-label="编辑 ${escapeHtml(connection.name)} 的名称">${icon("edit", 15)}</button><button class="icon-button" type="button" data-action="refresh-connection" data-connection-id="${escapeHtml(connection.id)}" title="只刷新此连接" aria-label="刷新 ${escapeHtml(connection.name)}">${icon("refresh", 15)}</button><button class="icon-button danger-button" type="button" data-action="delete-connection" data-connection-id="${escapeHtml(connection.id)}" ${connection.readOnly ? "disabled" : ""} title="${connection.readOnly ? "环境变量连接不能删除" : "删除连接"}" aria-label="删除 ${escapeHtml(connection.name)}">${icon("trash", 15)}</button></div></td>
    </tr>`).join("")}</tbody></table></div>` : `<div class="empty-connections"><p>尚未配置真实 API 连接</p><button class="primary-button" type="button" data-action="open-connection-modal">${icon("plus", 16)}添加第一个连接</button></div>`}
  </section>`;
}

function overviewMarkup(data) {
  return `${kpiMarkup(data.summary)}<div class="overview-grid">${trendMarkup({ rows: data.daily })}${rankingMarkup(data.models)}${attributionMarkup(data.projects, "projects")}</div>`;
}

function budgetMarkup(data) {
  const progress = Math.min(data.summary.budgetUsage ?? 0, 100) * 3.6;
  const alert = (data.summary.budgetUsage ?? 0) >= 80 ? "需关注" : "正常";
  return `<div class="budget-layout"><section class="budget-hero"><div class="budget-hero-copy"><span>本月预算使用</span><strong>${formatPercent(data.summary.budgetUsage)}</strong><p>已使用 ${formatCurrency(data.summary.estimatedCost)} / ${formatCurrency(data.summary.budgetUsd)}</p></div><div class="budget-ring" style="--progress:${progress}deg">${icon("dollar", 30)}</div></section><section class="budget-signals" aria-label="预算信号"><article>${icon("chart", 22)}<span>月末预测</span><strong>${formatCurrency(data.summary.projectedCost)}</strong></article><article>${icon("folder", 22)}<span>项目数量</span><strong>${data.projects.length}</strong></article><article class="warning">${icon("alert", 22)}<span>告警状态</span><strong>${alert}</strong></article><article>${icon("key", 22)}<span>活跃 Key</span><strong>${data.apiKeys.length}</strong></article></section>${attributionMarkup(data.projects, "projects", false)}</div>`;
}

function detailMarkup(view, data, meta) {
  if (view === "models") {
    const hourly = meta.granularity === "hour";
    const showTrend = !hourly || meta.hourlyAvailable;
    const rows = hourly ? data.hourly : data.daily;
    return `<div class="detail-page model-analysis-page">
      ${modelKpiMarkup(data.summary)}
      ${showTrend ? trendMarkup({
        rows,
        granularity: meta.granularity,
        timeZone: meta.timezone,
        title: hourly ? "小时 Token 趋势" : "每日 Token 趋势",
        drill: false,
      }) : ""}
      ${modelTableMarkup(data.models, data.summary.costIncomplete)}
    </div>`;
  }
  if (view === "projects") return `<div class="detail-page">${attributionMarkup(data.projects, "projects", false)}</div>`;
  if (view === "api-keys") return `<div class="detail-page connection-page">${connectionManagerMarkup()}${attributionMarkup(data.apiKeys, "api-keys", false)}</div>`;
  return `<div class="detail-page">${budgetMarkup(data)}</div>`;
}

async function loadConnections(render = true) {
  try {
    const response = await apiFetch("/api/connections");
    const body = await response.json();
    if (!response.ok || body.error) throw new Error(body.error?.message ?? "连接列表加载失败");
    state.connections = body.connections ?? [];
    state.connectionsError = null;
    if (state.connection !== "all" && !state.connections.some((connection) => connection.id === state.connection)) {
      state.connection = "all";
      writeUrlState();
    }
  } catch (error) {
    state.connectionsError = error instanceof Error ? error.message : "连接列表加载失败";
  }
  if (render) renderShell();
}

function clearAutoRefreshTimer() {
  if (state.autoRefreshTimer !== null) clearTimeout(state.autoRefreshTimer);
  state.autoRefreshTimer = null;
  clearCountdownTimer();
  updateCountdownNode();
}

function clearCountdownTimer(resetTarget = true) {
  if (state.countdownTimer !== null) clearTimeout(state.countdownTimer);
  state.countdownTimer = null;
  if (resetTarget) state.nextRefreshAt = null;
}

function startCountdownTimer() {
  clearCountdownTimer(false);
  updateCountdownNode();
  const remaining = remainingAutoRefreshSeconds(state.nextRefreshAt);
  if (remaining === null || remaining <= 0 || state.autoRefreshSeconds === 0 || document.hidden || state.loading || state.refreshing) return;
  const remainingMs = Math.max(0, state.nextRefreshAt - Date.now());
  const delay = Math.max(50, Math.min(1000, remainingMs - (remaining - 1) * 1000));
  state.countdownTimer = setTimeout(startCountdownTimer, delay);
}

function scheduleAutoRefresh() {
  clearAutoRefreshTimer();
  if (state.autoRefreshSeconds === 0 || document.hidden) return;
  state.nextRefreshAt = Date.now() + state.autoRefreshSeconds * 1000;
  startCountdownTimer();
  state.autoRefreshTimer = setTimeout(() => {
    state.autoRefreshTimer = null;
    if (!canRunAutoRefresh({
      seconds: state.autoRefreshSeconds,
      hidden: document.hidden,
      loading: state.loading,
      refreshing: state.refreshing,
    })) return;
    void loadData(true, "automatic");
  }, state.autoRefreshSeconds * 1000);
}

async function loadData(force = false, source = "filter") {
  clearAutoRefreshTimer();
  state.refreshSource = source;
  const requestId = state.requestId + 1;
  state.requestId = requestId;
  state.error = null;
  state.loading = !state.payload;
  state.refreshing = Boolean(state.payload);
  renderShell();
  if (state.refreshing) document.querySelector('[data-action="refresh"]')?.classList.add("refreshing");
  const params = new URLSearchParams({ range: state.range });
  if (state.model !== "all") params.set("model", state.model);
  if (state.connection !== "all") params.set("connection", state.connection);
  if (force) params.set("force", "1");
  try {
    const response = await apiFetch(`/api/usage?${params}`);
    const body = await response.json();
    if (!response.ok || body.error) throw new Error(body.error?.message ?? "Usage 数据加载失败");
    if (state.requestId !== requestId) return;
    state.payload = body;
    await loadConnections(false);
  } catch (error) {
    if (state.requestId !== requestId) return;
    state.error = error instanceof Error ? error.message : "Usage 数据加载失败";
  } finally {
    if (state.requestId === requestId) {
      state.loading = false;
      state.refreshing = false;
      renderShell();
      scheduleAutoRefresh();
    }
  }
}

async function exportCsv() {
  if (!state.payload) return;
  const params = new URLSearchParams({ range: state.range, view: state.view });
  if (state.model !== "all") params.set("model", state.model);
  if (state.connection !== "all") params.set("connection", state.connection);
  const response = await apiFetch(`/api/export?${params}`);
  if (!response.ok) throw new Error("导出失败");
  const objectUrl = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = `token-pulse-${state.view || "overview"}.csv`;
  anchor.click();
  URL.revokeObjectURL(objectUrl);
}

async function logout() {
  try {
    await apiFetch("/api/auth/logout", { method: "POST" });
  } finally {
    location.replace("/login");
  }
}

function openConnectionModal() {
  state.connectionModal = true;
  state.connectionFormError = null;
  renderShell();
}

function closeConnectionModal() {
  if (state.connectionSaving) return;
  state.connectionModal = false;
  state.connectionFormError = null;
  renderShell();
}

function openRenameModal(id) {
  const connection = state.connections.find((item) => item.id === id);
  if (!connection || connection.readOnly) return;
  state.renameConnectionId = id;
  state.renameModal = true;
  state.renameError = null;
  renderShell();
}

function closeRenameModal() {
  if (state.renameSaving) return;
  state.renameModal = false;
  state.renameConnectionId = null;
  state.renameError = null;
  renderShell();
}

async function submitConnection(form) {
  const submit = form.querySelector('button[type="submit"]');
  const formData = new FormData(form);
  const payload = Object.fromEntries(formData.entries());
  state.connectionSaving = true;
  submit.disabled = true;
  submit.textContent = "正在验证...";
  form.querySelector(".form-error")?.remove();
  try {
    const response = await apiFetch("/api/connections", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await response.json();
    if (!response.ok || body.error) throw new Error(body.error?.message ?? "连接添加失败");
    state.connectionModal = false;
    state.connectionFormError = null;
    await loadConnections(false);
    await loadData(true, "manual");
  } catch (error) {
    state.connectionFormError = error instanceof Error ? error.message : "连接添加失败";
    const message = document.createElement("div");
    message.className = "form-error";
    message.setAttribute("role", "alert");
    message.textContent = state.connectionFormError;
    form.querySelector(".dialog-actions")?.before(message);
    submit.disabled = false;
    submit.innerHTML = `${icon("check", 16)}验证并添加`;
  } finally {
    state.connectionSaving = false;
  }
}

async function submitRename(form) {
  const submit = form.querySelector('button[type="submit"]');
  const name = form.elements.name.value;
  state.renameSaving = true;
  submit.disabled = true;
  submit.textContent = "正在保存...";
  form.querySelector(".form-error")?.remove();
  try {
    const response = await apiFetch(`/api/connections/${encodeURIComponent(state.renameConnectionId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const body = await response.json();
    if (!response.ok || body.error) throw new Error(body.error?.message ?? "连接名称修改失败");
    state.renameModal = false;
    state.renameConnectionId = null;
    state.renameError = null;
    await loadConnections(false);
    await loadData(true, "manual");
  } catch (error) {
    state.renameError = error instanceof Error ? error.message : "连接名称修改失败";
    const message = document.createElement("div");
    message.className = "form-error";
    message.setAttribute("role", "alert");
    message.textContent = state.renameError;
    form.querySelector(".dialog-actions")?.before(message);
    submit.disabled = false;
    submit.innerHTML = `${icon("check", 16)}保存名称`;
  } finally {
    state.renameSaving = false;
  }
}

async function deleteConnection(id) {
  const connection = state.connections.find((item) => item.id === id);
  if (!connection || connection.readOnly) return;
  const confirmation = connection.source === "environment"
    ? `确定停用“${connection.name}”吗？它将从看板中移除，但不会删除 .env.local 中的 API Key。`
    : `确定删除“${connection.name}”吗？本机保存的 API Key 将同时移除。`;
  if (!window.confirm(confirmation)) return;
  try {
    const response = await apiFetch(`/api/connections/${encodeURIComponent(id)}`, { method: "DELETE" });
    const body = await response.json();
    if (!response.ok || body.error) throw new Error(body.error?.message ?? "连接删除失败");
    if (state.connection === id) state.connection = "all";
    writeUrlState();
    await loadConnections(false);
    await loadData(true, "manual");
  } catch (error) {
    state.connectionsError = error instanceof Error ? error.message : "连接删除失败";
    renderShell();
  }
}

document.addEventListener("click", (event) => {
  if (event.target.matches("[data-modal-backdrop]")) {
    closeConnectionModal();
    return;
  }
  if (event.target.matches("[data-rename-backdrop]")) {
    closeRenameModal();
    return;
  }
  const viewButton = event.target.closest("[data-view]");
  if (viewButton) {
    state.view = viewButton.dataset.view;
    writeUrlState();
    renderShell();
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }
  const action = event.target.closest("[data-action]")?.dataset.action;
  if (action === "refresh") void loadData(true, "manual");
  if (action === "retry") void loadData(false, "manual");
  if (action === "export") void exportCsv();
  if (action === "logout") void logout();
  if (action === "open-connection-modal") openConnectionModal();
  if (action === "close-connection-modal") closeConnectionModal();
  if (action === "open-rename-modal") openRenameModal(event.target.closest("[data-connection-id]")?.dataset.connectionId);
  if (action === "close-rename-modal") closeRenameModal();
  if (action === "delete-connection") void deleteConnection(event.target.closest("[data-connection-id]")?.dataset.connectionId);
  if (action === "refresh-connection") {
    state.connection = event.target.closest("[data-connection-id]")?.dataset.connectionId ?? "all";
    writeUrlState();
    void loadData(true, "manual");
  }
});

document.addEventListener("change", (event) => {
  if (event.target.id === "range-select") {
    state.range = event.target.value;
    writeUrlState();
    void loadData(false, "filter");
  }
  if (event.target.id === "model-select") {
    state.model = event.target.value;
    writeUrlState();
    void loadData(false, "filter");
  }
  if (event.target.id === "connection-select") {
    state.connection = event.target.value;
    writeUrlState();
    void loadData(false, "filter");
  }
  if (event.target.id === "auto-refresh-select") {
    state.autoRefreshSeconds = parseAutoRefreshSeconds(event.target.value);
    writeAutoRefreshPreference(state.autoRefreshSeconds);
    scheduleAutoRefresh();
  }
  if (event.target.id === "adapter-select") {
    const form = event.target.form;
    const isOpenAi = event.target.value === "openai";
    form.querySelector(".openai-only").hidden = !isOpenAi;
  }
});

document.addEventListener("submit", (event) => {
  if (event.target.id === "rename-connection-form") {
    event.preventDefault();
    void submitRename(event.target);
    return;
  }
  if (event.target.id !== "connection-form") return;
  event.preventDefault();
  void submitConnection(event.target);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state.connectionModal) closeConnectionModal();
  if (event.key === "Escape" && state.renameModal) closeRenameModal();
});

window.addEventListener("popstate", () => {
  Object.assign(state, readUrlState());
  void loadData(false, "filter");
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    clearAutoRefreshTimer();
    return;
  }
  if (state.autoRefreshSeconds === 0) return;
  if (state.loading || state.refreshing) return;
  void loadData(true, "visibility");
});

renderShell();
void (async () => {
  await loadConnections(false);
  await loadData(false, "initial");
})();

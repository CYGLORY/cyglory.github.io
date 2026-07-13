# Token Pulse Model Analysis Hourly Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add global today/yesterday ranges, truthful hourly trends for supported connections, and a detailed KPI/table model analysis view while silently hiding hourly charts whenever TokenPro is included.

**Architecture:** Introduce a pure range/timezone module that resolves named ranges into date strings and epoch boundaries. Extend normalized aggregation with additive `hourly` data, have each adapter declare hourly capability, apply an all-or-none merge rule, and let the existing `/api/usage` response expose range metadata that drives one adaptive SVG chart and a detailed model table.

**Tech Stack:** Node.js 20+ ES modules, `Intl.DateTimeFormat`, built-in HTTP/fetch, built-in Node test runner, browser ES modules, native SVG and CSS.

## Global Constraints

- Global ranges are exactly `today`, `yesterday`, `7`, `30`, and `90`; default is `30`.
- URL `range` is authoritative, with read-only compatibility for legacy `days=7|30|90`.
- Named range boundaries use `USAGE_TIMEZONE`, currently `Asia/Shanghai`, never browser-local time.
- Only explicit today/yesterday ranges use hourly granularity; legacy start/end requests remain daily.
- OpenAI-compatible single-day requests use `bucket_width=1h`; TokenPro never fabricates hourly data.
- If any selected successful connection lacks hourly capability, the aggregate hourly chart is hidden without a warning or placeholder.
- Other pages keep daily trends; the hourly chart exists only on model analysis.
- No cache-hit-rate, dual axis, hourly estimation, averaging, or local sampling is allowed.
- Existing authentication, secret handling, automatic refresh, countdown, stale cache, CSV, connection management, and 7/30/90-day behavior must remain compatible.
- The workspace has unusable Git metadata, so implementation checkpoints cannot be committed.

---

### Task 1: Timezone-Aware Named Ranges

**Files:**
- Create: `lib/range.mjs`
- Create: `test/range.test.mjs`

**Interfaces:**
- Produces: `VALID_RANGES: readonly string[]`
- Produces: `parseRange(value, legacyDays?): "today" | "yesterday" | "7" | "30" | "90"`
- Produces: `dateKeyInTimeZone(value, timeZone): string`
- Produces: `resolveUsageRange({ range, timeZone, now }): UsageRange`
- Produces: `resolveExplicitDateRange({ start, end, timeZone }): UsageRange`
- Produces: `bucketWidthFor(granularity): "1h" | "1d"`

- [ ] **Step 1: Write failing range and timezone tests**

```js
import assert from "node:assert/strict";
import test from "node:test";
import {
  bucketWidthFor,
  dateKeyInTimeZone,
  parseRange,
  resolveExplicitDateRange,
  resolveUsageRange,
} from "../lib/range.mjs";

test("named ranges accept legacy days and reject unsupported values", () => {
  assert.equal(parseRange("today"), "today");
  assert.equal(parseRange("yesterday"), "yesterday");
  assert.equal(parseRange("7"), "7");
  assert.equal(parseRange(undefined, "90"), "90");
  assert.equal(parseRange("1"), "30");
});

test("Asia Shanghai today and yesterday resolve to timezone day boundaries", () => {
  const now = new Date("2026-07-13T01:30:00.000Z");
  const today = resolveUsageRange({ range: "today", timeZone: "Asia/Shanghai", now });
  assert.deepEqual(
    { start: today.start, end: today.end, days: today.days, granularity: today.granularity },
    { start: "2026-07-13", end: "2026-07-13", days: 1, granularity: "hour" },
  );
  assert.equal(today.startEpoch, Date.parse("2026-07-12T16:00:00.000Z") / 1000);
  assert.equal(today.endEpoch, Date.parse("2026-07-13T15:59:59.000Z") / 1000);

  const yesterday = resolveUsageRange({ range: "yesterday", timeZone: "Asia/Shanghai", now });
  assert.equal(yesterday.start, "2026-07-12");
  assert.equal(yesterday.startEpoch, Date.parse("2026-07-11T16:00:00.000Z") / 1000);
  assert.equal(yesterday.endEpoch, Date.parse("2026-07-12T15:59:59.000Z") / 1000);
});

test("multi-day ranges stay daily and bucket width follows granularity", () => {
  const range = resolveUsageRange({ range: "7", timeZone: "Asia/Shanghai", now: new Date("2026-07-13T01:30:00Z") });
  assert.equal(range.start, "2026-07-07");
  assert.equal(range.end, "2026-07-13");
  assert.equal(range.days, 7);
  assert.equal(range.granularity, "day");
  assert.equal(bucketWidthFor("hour"), "1h");
  assert.equal(bucketWidthFor("day"), "1d");
  assert.equal(dateKeyInTimeZone("2026-07-12T16:30:00Z", "Asia/Shanghai"), "2026-07-13");
  const explicit = resolveExplicitDateRange({ start: "2026-07-01", end: "2026-07-02", timeZone: "Asia/Shanghai" });
  assert.equal(explicit.granularity, "day");
  assert.equal(explicit.days, 2);
});
```

- [ ] **Step 2: Run the focused test and verify failure**

Run: `node --test test/range.test.mjs`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `lib/range.mjs`.

- [ ] **Step 3: Implement pure named-range resolution**

Implement `lib/range.mjs` with no process or DOM dependencies:

```js
export const VALID_RANGES = Object.freeze(["today", "yesterday", "7", "30", "90"]);

export function parseRange(value, legacyDays) {
  const candidate = String(value ?? legacyDays ?? "30");
  return VALID_RANGES.includes(candidate) ? candidate : "30";
}

function partsAt(value, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(value));
  return Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, Number(part.value)]));
}

export function dateKeyInTimeZone(value, timeZone) {
  const { year, month, day } = partsAt(value, timeZone);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function shiftDateKey(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function zonedMidnightEpoch(dateKey, timeZone) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const utcGuess = Date.UTC(year, month - 1, day);
  const offsetAt = (epochMs) => {
    const local = partsAt(epochMs, timeZone);
    return Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second) - epochMs;
  };
  let epochMs = utcGuess - offsetAt(utcGuess);
  epochMs = utcGuess - offsetAt(epochMs);
  return Math.floor(epochMs / 1000);
}

export function resolveUsageRange({ range, timeZone, now = new Date() }) {
  const normalized = parseRange(range);
  const today = dateKeyInTimeZone(now, timeZone);
  const days = normalized === "today" || normalized === "yesterday" ? 1 : Number(normalized);
  const end = normalized === "yesterday" ? shiftDateKey(today, -1) : today;
  const start = shiftDateKey(end, -(days - 1));
  return {
    range: normalized,
    start,
    end,
    days,
    granularity: normalized === "today" || normalized === "yesterday" ? "hour" : "day",
    startEpoch: zonedMidnightEpoch(start, timeZone),
    endEpoch: zonedMidnightEpoch(shiftDateKey(end, 1), timeZone) - 1,
  };
}

export function resolveExplicitDateRange({ start, end, timeZone }) {
  const days = Math.floor((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
  return {
    range: null,
    start,
    end,
    days,
    granularity: "day",
    startEpoch: zonedMidnightEpoch(start, timeZone),
    endEpoch: zonedMidnightEpoch(shiftDateKey(end, 1), timeZone) - 1,
  };
}

export function bucketWidthFor(granularity) {
  return granularity === "hour" ? "1h" : "1d";
}
```

- [ ] **Step 4: Run range tests**

Run: `node --test test/range.test.mjs`

Expected: 3 tests pass and 0 fail.

### Task 2: Hourly Aggregation and Demo Records

**Files:**
- Modify: `lib/usage.mjs`
- Modify: `lib/demo.mjs`
- Modify: `test/usage.test.mjs`

**Interfaces:**
- Consumes: `dateKeyInTimeZone` from Task 1.
- Changes: `aggregateUsage(records, budgetUsd, periodDays, options?)`
- Produces: `data.hourly: Array<HourlyMetrics>` for hour-granularity options.
- Produces: `createDemoHourlyRecords(startEpoch, endEpoch, nowEpoch?)`.

- [ ] **Step 1: Add failing hourly aggregation tests**

Add a test with a fixed Shanghai-aligned start epoch, records in hours 0 and 2, and hour 1 absent:

```js
test("hourly aggregation fills elapsed empty hours without adding future hours", () => {
  const startEpoch = Date.parse("2026-07-12T16:00:00Z") / 1000;
  const base = createDemoRecords("2026-07-13", "2026-07-13")[0];
  const records = [
    { ...base, bucketStart: new Date(startEpoch * 1000).toISOString(), bucketEnd: new Date((startEpoch + 3600) * 1000).toISOString(), inputTokens: 100, outputTokens: 10 },
    { ...base, bucketStart: new Date((startEpoch + 7200) * 1000).toISOString(), bucketEnd: new Date((startEpoch + 10800) * 1000).toISOString(), inputTokens: 300, outputTokens: 30 },
  ];
  const data = aggregateUsage(records, 1000, 1, {
    granularity: "hour",
    timeZone: "Asia/Shanghai",
    startEpoch,
    endEpoch: startEpoch + 86_399,
    nowEpoch: startEpoch + 2 * 3600 + 900,
  });
  assert.equal(data.hourly.length, 3);
  assert.equal(data.hourly[0].inputTokens, 100);
  assert.equal(data.hourly[1].inputTokens, 0);
  assert.equal(data.hourly[2].inputTokens, 300);
  assert.equal(data.daily[0].date, "2026-07-13");
});
```

Add a deterministic demo test for `createDemoHourlyRecords` that expects repeated calls to be deep-equal and every record bucket to span one hour.

- [ ] **Step 2: Run focused tests and verify failure**

Run: `node --test test/usage.test.mjs`

Expected: FAIL because `createDemoHourlyRecords` and `data.hourly` do not exist.

- [ ] **Step 3: Extend aggregation with daily timezone keys and hourly buckets**

Import `dateKeyInTimeZone`. Change `aggregateUsage` to accept:

```js
const defaults = {
  granularity: "day",
  timeZone: "UTC",
  startEpoch: undefined,
  endEpoch: undefined,
  nowEpoch: Math.floor(Date.now() / 1000),
};
```

Use `dateKeyInTimeZone(record.bucketStart, options.timeZone)` for `dailyMap`. For hourly mode, map each record to `options.startEpoch + Math.floor((recordEpoch - options.startEpoch) / 3600) * 3600`, aggregate with existing `add`, and emit zero-filled buckets from the range start through:

```js
const rangeEndExclusive = options.endEpoch + 1;
const elapsedEndExclusive = Math.min(
  rangeEndExclusive,
  options.startEpoch + (Math.floor((options.nowEpoch - options.startEpoch) / 3600) + 1) * 3600,
);
```

For yesterday, `nowEpoch` is after the range, so all 24 buckets emit. Each output row uses `timestamp: new Date(epoch * 1000).toISOString()` plus `emptyAggregate()` metrics.

- [ ] **Step 4: Add deterministic hourly demo records**

Implement `createDemoHourlyRecords(startEpoch, endEpoch, nowEpoch = Math.floor(Date.now() / 1000))` by iterating elapsed hourly buckets and the existing four project/model pairs. Derive deterministic token values from `hash(`${timestamp}-${project.id}`)` and keep the same record contract, with one-hour `bucketStart`/`bucketEnd` values.

- [ ] **Step 5: Run usage tests**

Run: `node --test test/usage.test.mjs`

Expected: all existing and new usage/demo tests pass.

### Task 3: Adapter Capabilities, Multi-Connection Merge, and Server Contract

**Files:**
- Modify: `lib/tokenpro.mjs`
- Modify: `lib/multi-usage.mjs`
- Modify: `server.mjs`
- Modify: `test/tokenpro.test.mjs`
- Modify: `test/multi-usage.test.mjs`

**Interfaces:**
- Consumes: `resolveUsageRange` and `bucketWidthFor` from Task 1; hourly aggregation from Task 2.
- Adapter result adds: `hourlyAvailable: boolean`.
- `mergeDashboardResults(results, budgetUsd, periodDays, { hourlyAvailable })` merges or suppresses `data.hourly`.
- `/api/usage` meta adds: `range`, `granularity`, `hourlyAvailable`, and `timezone`.

- [ ] **Step 1: Add failing TokenPro and merge capability tests**

In `test/tokenpro.test.mjs`, assert `adaptTokenProUsage(...).hourlyAvailable === false` and `data.hourly` is empty.

Extend the multi-usage fixture with `hourlyAvailable` and `data.hourly`. Add tests proving:

```js
const supported = mergeDashboardResults([openAiA, openAiB], 100, 1, { hourlyAvailable: true });
assert.equal(supported.hourly.length, 1);
assert.equal(supported.hourly[0].inputTokens, openAiA.data.hourly[0].inputTokens + openAiB.data.hourly[0].inputTokens);

const hidden = mergeDashboardResults([openAiA, tokenPro], 100, 1, { hourlyAvailable: false });
assert.deepEqual(hidden.hourly, []);
```

- [ ] **Step 2: Run focused adapter tests and verify failure**

Run: `node --test test/tokenpro.test.mjs test/multi-usage.test.mjs`

Expected: FAIL on missing capability/hourly behavior.

- [ ] **Step 3: Add TokenPro capability without hourly warnings**

Return `hourlyAvailable: false` and `data.hourly: []` from `adaptTokenProUsage`. Add a `granularity` option. Only emit the existing model-trend warning when `model && granularity === "day"`; single-day hour mode emits no warning.

- [ ] **Step 4: Add hourly merge with the all-or-none switch**

In `mergeDashboardResults`, create an hourly map keyed by `timestamp`. Only iterate and return merged rows when `options.hourlyAvailable === true`; otherwise return `hourly: []`. Reuse `emptyMetrics()` and `addMetrics()` so cost incompleteness follows existing behavior.

- [ ] **Step 5: Replace server date parsing with named ranges**

Import range and demo helpers. In `parseUsageQuery`:

```js
const timeZone = process.env.USAGE_TIMEZONE ?? "Asia/Shanghai";
const namedRange = url.searchParams.get("range");
const legacyDays = url.searchParams.get("days");
const resolved = resolveUsageRange({ range: parseRange(namedRange, legacyDays), timeZone });
```

If no named/legacy range exists and valid `start/end` are supplied, validate the 1-to-180-day limit and call `resolveExplicitDateRange({ start, end, timeZone })`. Return `timeZone` with the query.

Use `query.startEpoch`, `query.endEpoch`, `bucketWidthFor(query.granularity)`, and `limit=24` for hour or `31` for day in `fetchUsageRecords`. Keep existing group fields and pagination.

- [ ] **Step 6: Carry capability through connection loading and aggregation**

OpenAI-compatible results return `hourlyAvailable: query.granularity === "hour"` and call:

```js
aggregateUsage(records, budgetUsd, query.days, {
  granularity: query.granularity,
  timeZone: query.timeZone,
  startEpoch: query.startEpoch,
  endEpoch: query.endEpoch,
});
```

TokenPro passes `granularity` to its adapter. Demo mode uses `createDemoHourlyRecords` for hour mode and declares capability true.

In live aggregation:

```js
const hourlyAvailable = query.granularity === "hour" && successes.every((item) => item.hourlyAvailable);
const data = mergeDashboardResults(successes, budgetUsd, query.days, { hourlyAvailable });
```

When mapping settled connection results into `successes`, copy `hourlyAvailable: item.loaded.hourlyAvailable` alongside `data`, `warnings`, and `connection`; otherwise the all-or-none rule has no capability input.

Return `hourlyAvailable` alongside loaded data. Add the four new response meta fields, include range/granularity/timezone in the cache key, and make `handleExport` reuse `parseUsageQuery` unchanged.

- [ ] **Step 7: Update connection validation query**

Use a resolved 7-day daily range for credential validation so the query has `startEpoch`, `endEpoch`, `granularity`, and `timeZone` without forcing hourly support.

- [ ] **Step 8: Run server and adapter tests**

Run:

```powershell
npm.cmd test
node --check server.mjs
node --check lib\multi-usage.mjs
node --check lib\tokenpro.mjs
```

Expected: all tests pass and syntax checks succeed.

### Task 4: Global Range State and Detailed Model Analysis UI

**Files:**
- Modify: `app/app.js`
- Modify: `app/styles.css`
- Modify: `app/index.html`

**Interfaces:**
- Consumes: `data.hourly` and new response meta from Task 3.
- Replaces client `state.days` with `state.range` while reading legacy URL days.
- Produces: model KPI section, adaptive trend section, and model detail table.

- [ ] **Step 1: Convert URL and request state to named ranges**

Add:

```js
const RANGE_OPTIONS = [
  ["today", "今天"],
  ["yesterday", "昨天"],
  ["7", "过去 7 天"],
  ["30", "过去 30 天"],
  ["90", "过去 90 天"],
];
```

`readUrlState()` accepts a valid `range`; otherwise maps legacy `days`; otherwise uses `"30"`. `writeUrlState()` omits default 30 and writes `range` for every non-default value. Replace the date select id with `range-select` and retain `aria-label="日期范围"`.

In `loadData` and `exportCsv`, remove client start/end calculations and initialize params with `{ range: state.range }`. Keep model, connection, force, and view parameters unchanged.

- [ ] **Step 2: Add model KPI markup**

Create `modelKpiMarkup(summary)` with exactly five items from the spec. Reuse existing token formatting and show cached tokens with `summary.cachedInputTokens`. Use a separate `.model-kpi-grid` so overview KPI behavior is unchanged.

- [ ] **Step 3: Generalize trend rendering to hourly or daily series**

Change trend rendering to accept `{ rows, granularity, timeZone, title, drill }`. Read `date` for day rows and `timestamp` for hourly rows. Build at most six unique label indexes with:

```js
const labelCount = Math.min(6, rows.length);
const labelIndexes = [...new Set(Array.from({ length: labelCount }, (_, index) =>
  labelCount === 1 ? 0 : Math.round(index * (rows.length - 1) / (labelCount - 1)),
))];
```

Use `Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone })` for hourly X labels and existing month/day formatting for daily labels. Keep input/output lines, focusable points, summary text, and SVG `<title>` values.

- [ ] **Step 4: Replace model ranking with a detailed table**

Create `modelTableMarkup(models, costIncomplete)` using the existing `.table-panel`/`.table-scroll` patterns and seven columns. Render total/input/output/request/cost/share with existing format helpers. Do not use the overview ranking list on the models page.

- [ ] **Step 5: Compose the model page from response meta**

Pass `state.payload.meta` into `detailMarkup`. For models:

```js
const hourly = meta.granularity === "hour";
const showTrend = !hourly || meta.hourlyAvailable;
const rows = hourly ? data.hourly : data.daily;
return `<div class="detail-page model-analysis-page">
  ${modelKpiMarkup(data.summary)}
  ${showTrend ? trendMarkup({ rows, granularity: meta.granularity, timeZone: meta.timezone, title: hourly ? "小时 Token 趋势" : "每日 Token 趋势", drill: false }) : ""}
  ${modelTableMarkup(data.models, data.summary.costIncomplete)}
</div>`;
```

Other pages keep using daily data. TokenPro single-day mode produces no empty trend container.

- [ ] **Step 6: Add responsive model-detail styles**

Desktop uses a five-column `.model-kpi-grid`, a full-width model trend panel, and a full-width model table. At `max-width: 760px`, use two KPI columns, keep chart width stable, set a practical table `min-width`, and rely on `.table-scroll` for horizontal scrolling. Do not change font sizes with viewport units.

- [ ] **Step 7: Bump cache version and run static checks**

Change `app.js?v=9` to `app.js?v=10`. Run:

```powershell
node --check app\app.js
npm.cmd run build
```

Expected: syntax passes, `dist/index.html` references v10, and the built files contain range/hourly/model-detail markup.

### Task 5: Documentation, Runtime QA, Compatibility, and Secure Packaging

**Files:**
- Modify: `README.md`
- Modify: `outputs/token-pulse-dashboard.zip`
- No committed screenshots or temporary QA scripts.

**Interfaces:**
- Consumes: completed server and frontend contract.
- Produces: verified live TokenPro silent-hide behavior, simulated/demo hourly proof, responsive evidence, and a secret-safe archive.

- [ ] **Step 1: Document named ranges and data-source capability**

Update README features, API query examples, TokenPro limitations, OpenAI `1h` behavior, global range URL state, and the model detail columns. State explicitly that TokenPro hourly charts hide silently and are never estimated.

- [ ] **Step 2: Run the complete automated suite and build**

Run:

```powershell
npm.cmd test
npm.cmd run build
```

Expected: all existing and new tests pass and build completes.

- [ ] **Step 3: Restart and verify protected runtime**

Restart `server.mjs`, verify `0.0.0.0:4173`, current LAN IPv4 reachability, unauthenticated API `401`, authenticated today/yesterday/7-day requests, and response metadata. Only inspect schema/counts and masked values; never print credentials.

- [ ] **Step 4: Validate real TokenPro behavior with in-app Browser**

Target flow: model analysis -> choose today -> 5 KPI render -> no hourly trend section -> model detail table renders -> choose yesterday -> same truthful silent-hide behavior -> choose 7 days -> daily trend returns. Check page identity, meaningful DOM, no framework overlay, console errors/warnings, and exact URL state.

- [ ] **Step 5: Validate hourly-capable UI with demo or deterministic fixture**

Create `work/demo-runtime` from an explicit copy of `app`, `lib`, `server.mjs`, and `package.json`, without `.env.local` or either local connection file. Start that copy on `127.0.0.1:4174` with all `USAGE_*` variables cleared so the existing deterministic demo path is active. Validate today’s hourly X axis, yesterday’s 24 buckets, keyboard-readable points, 5 KPI, and seven-column table. Stop the temporary process and remove only the verified `work/demo-runtime` path afterward. Do not fake TokenPro capability or mutate the real local connection files.

- [ ] **Step 6: Validate desktop and 390-pixel mobile layout**

Verify no page-level horizontal overflow, no overlapping filter controls, readable hour labels, two-column mobile KPI layout, and table-local horizontal scroll. Capture desktop and mobile screenshots outside the repository and reset the temporary viewport.

- [ ] **Step 7: Rebuild and scan the delivery ZIP**

Run:

```powershell
tar.exe -a -c -f outputs\token-pulse-dashboard.zip app dist lib scripts test docs server.mjs package.json README.md .env.example .gitignore
```

Verify required new files are present; `.env.local`, local connection files, logs, screenshots, and temporary fixtures are absent; and all local API keys/dashboard password have zero matches in source, API responses, build, and extracted ZIP.

- [ ] **Step 8: Produce the QA handoff**

Report tests/build totals, live TokenPro silent-hide evidence, hourly demo evidence, desktop/mobile checks, current LAN URL, ZIP hash/size, security scan counts, and any Browser Page Visibility limitation. Place screenshots consecutively at the end.

# Token Pulse Auto Refresh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a persisted 0/5/30/60-second automatic refresh control that defaults to 30 seconds, bypasses the server cache, pauses in the background, and never overlaps Usage requests.

**Architecture:** Keep interval validation in a small browser-safe pure module, while `app/app.js` owns timer lifecycle and page visibility events. Use one-shot `setTimeout` scheduling after each completed request instead of `setInterval`; the existing `requestId` protection remains responsible for ignoring stale responses.

**Tech Stack:** Browser ES modules, DOM APIs, `localStorage`, Page Visibility API, Node.js built-in test runner, existing Node HTTP server and native CSS.

## Global Constraints

- Allowed refresh values are exactly `0`, `5`, `30`, and `60` seconds; missing or invalid values resolve to `30`.
- Automatic refresh calls `/api/usage` with `force=1`.
- Hidden pages do not run automatic refresh; returning to a visible page triggers one immediate refresh.
- Automatic refresh must not overlap an initial, filter, manual, visibility, or previous automatic request.
- Refresh preference stays in browser `localStorage` and never enters the URL, server configuration, ZIP secrets, or API payloads.
- Desktop and 390-pixel mobile layouts are first-class acceptance surfaces.
- The workspace has unusable Git metadata, so implementation checkpoints cannot be committed.

---

### Task 1: Pure Auto-Refresh Policy

**Files:**
- Create: `app/auto-refresh.js`
- Create: `test/auto-refresh.test.mjs`

**Interfaces:**
- Produces: `AUTO_REFRESH_INTERVALS: readonly number[]`
- Produces: `DEFAULT_AUTO_REFRESH_SECONDS: 30`
- Produces: `parseAutoRefreshSeconds(value: unknown): 0 | 5 | 30 | 60`
- Produces: `canRunAutoRefresh({ seconds, hidden, loading, refreshing }): boolean`

- [ ] **Step 1: Write the failing policy tests**

```js
import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_AUTO_REFRESH_SECONDS,
  parseAutoRefreshSeconds,
  canRunAutoRefresh,
} from "../app/auto-refresh.js";

test("auto refresh defaults to 30 seconds and accepts the supported choices", () => {
  assert.equal(DEFAULT_AUTO_REFRESH_SECONDS, 30);
  for (const value of [0, 5, 30, 60]) {
    assert.equal(parseAutoRefreshSeconds(value), value);
    assert.equal(parseAutoRefreshSeconds(String(value)), value);
  }
  for (const value of [undefined, null, "", 1, 10, 300, "fast", NaN]) {
    assert.equal(parseAutoRefreshSeconds(value), 30);
  }
});

test("auto refresh only runs for a visible idle page with a nonzero interval", () => {
  assert.equal(canRunAutoRefresh({ seconds: 30, hidden: false, loading: false, refreshing: false }), true);
  assert.equal(canRunAutoRefresh({ seconds: 0, hidden: false, loading: false, refreshing: false }), false);
  assert.equal(canRunAutoRefresh({ seconds: 30, hidden: true, loading: false, refreshing: false }), false);
  assert.equal(canRunAutoRefresh({ seconds: 30, hidden: false, loading: true, refreshing: false }), false);
  assert.equal(canRunAutoRefresh({ seconds: 30, hidden: false, loading: false, refreshing: true }), false);
});
```

- [ ] **Step 2: Run the focused test and verify it fails**

Run: `node --test test/auto-refresh.test.mjs`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `app/auto-refresh.js`.

- [ ] **Step 3: Implement the pure policy module**

```js
export const AUTO_REFRESH_INTERVALS = Object.freeze([0, 5, 30, 60]);
export const DEFAULT_AUTO_REFRESH_SECONDS = 30;

export function parseAutoRefreshSeconds(value) {
  if (value === null || value === undefined || value === "") return DEFAULT_AUTO_REFRESH_SECONDS;
  const parsed = Number(value);
  return AUTO_REFRESH_INTERVALS.includes(parsed) ? parsed : DEFAULT_AUTO_REFRESH_SECONDS;
}

export function canRunAutoRefresh({ seconds, hidden, loading, refreshing }) {
  return seconds > 0 && !hidden && !loading && !refreshing;
}
```

- [ ] **Step 4: Run the focused test and verify it passes**

Run: `node --test test/auto-refresh.test.mjs`

Expected: 2 tests pass and 0 fail.

### Task 2: Timer Lifecycle and Request Coordination

**Files:**
- Modify: `app/app.js:1-60`
- Modify: `app/app.js:335-365`
- Modify: `app/app.js:520-600`

**Interfaces:**
- Consumes: `parseAutoRefreshSeconds` and `canRunAutoRefresh` from Task 1.
- Produces: `scheduleAutoRefresh()`, `clearAutoRefreshTimer()`, and visibility-aware calls to `loadData(force, source)`.

- [ ] **Step 1: Import the policy and initialize persisted state**

Add the module import and storage helpers:

```js
import {
  AUTO_REFRESH_INTERVALS,
  DEFAULT_AUTO_REFRESH_SECONDS,
  parseAutoRefreshSeconds,
  canRunAutoRefresh,
} from "./auto-refresh.js";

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
    // The current page session still keeps the selected value.
  }
}
```

Extend `state` with:

```js
autoRefreshSeconds: readAutoRefreshPreference(),
autoRefreshTimer: null,
refreshSource: "initial",
```

- [ ] **Step 2: Add single-timer scheduling helpers**

```js
function clearAutoRefreshTimer() {
  if (state.autoRefreshTimer !== null) clearTimeout(state.autoRefreshTimer);
  state.autoRefreshTimer = null;
}

function scheduleAutoRefresh() {
  clearAutoRefreshTimer();
  if (state.autoRefreshSeconds === 0 || document.hidden) return;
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
```

- [ ] **Step 3: Make every data load reset the timer after completion**

Change the signature to `async function loadData(force = false, source = "filter")`. At entry, call `clearAutoRefreshTimer()` and assign `state.refreshSource = source`. In the existing active-request `finally` branch, call `scheduleAutoRefresh()` after `renderShell()`.

Use explicit sources at call sites:

```js
if (action === "refresh") void loadData(true, "manual");
if (event.target.id === "days-select") void loadData(false, "filter");
if (event.target.id === "model-select") void loadData(false, "filter");
if (event.target.id === "connection-select") void loadData(false, "filter");
```

Connection mutations and per-connection refreshes continue to use `force=true`, with `"manual"` as their source. Initial boot uses `loadData(false, "initial")`.

- [ ] **Step 4: Add preference changes and Page Visibility handling**

Add to the existing `change` listener:

```js
if (event.target.id === "auto-refresh-select") {
  state.autoRefreshSeconds = parseAutoRefreshSeconds(event.target.value);
  writeAutoRefreshPreference(state.autoRefreshSeconds);
  scheduleAutoRefresh();
}
```

Add the visibility listener:

```js
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    clearAutoRefreshTimer();
    return;
  }
  if (state.autoRefreshSeconds === 0) return;
  if (state.loading || state.refreshing) return;
  void loadData(true, "visibility");
});
```

- [ ] **Step 5: Run all unit tests**

Run: `npm.cmd test`

Expected: all existing tests plus the 2 new auto-refresh tests pass.

### Task 3: Refresh Control, Responsive Layout, Cache Version, and Documentation

**Files:**
- Modify: `app/app.js:140-160`
- Modify: `app/styles.css:52-75`
- Modify: `app/styles.css:230-290`
- Modify: `app/index.html:15`
- Modify: `README.md:5-18`

**Interfaces:**
- Consumes: `AUTO_REFRESH_INTERVALS` and `state.autoRefreshSeconds`.
- Produces: one accessible `select#auto-refresh-select` rendered in every view.

- [ ] **Step 1: Render the accessible interval selector**

Insert before the manual refresh button in `filterMarkup()`:

```js
<label class="auto-refresh-control">
  <span>自动刷新</span>
  <select id="auto-refresh-select" aria-label="自动刷新">
    ${AUTO_REFRESH_INTERVALS.map((seconds) => `<option value="${seconds}" ${state.autoRefreshSeconds === seconds ? "selected" : ""}>${seconds === 0 ? "关闭" : `${seconds} 秒`}</option>`).join("")}
  </select>
</label>
```

- [ ] **Step 2: Style desktop and mobile layouts**

Add desktop rules:

```css
.auto-refresh-control { height: 34px; display: inline-flex; align-items: center; gap: 7px; padding-left: 9px; color: var(--muted); background: #fff; border: 1px solid #ccd4df; border-radius: 5px; font-size: 10px; font-weight: 700; white-space: nowrap; }
.auto-refresh-control select { height: 100%; min-width: 66px; padding: 0 24px 0 7px; color: #445064; background: transparent; border: 0; font: inherit; }
.auto-refresh-control:focus-within { border-color: var(--blue); outline: 2px solid rgba(23, 105, 224, .14); outline-offset: 1px; }
```

At `max-width: 760px`, make `.auto-refresh-control` span the full filter grid width with a 38-pixel height. At `max-width: 420px`, preserve the full-width row and confirm the manual refresh and export controls occupy unambiguous rows without horizontal overflow.

- [ ] **Step 3: Bump the browser cache version**

Change `/app.js?v=7` to `/app.js?v=8` in `app/index.html`.

- [ ] **Step 4: Document the feature**

Update the README feature list and add a short “自动刷新” section stating:

- default 30 seconds;
- choices are off, 5, 30, and 60 seconds;
- preference is browser-local;
- automatic requests bypass the 60-second cache;
- hidden pages pause and refresh immediately when visible again.

- [ ] **Step 5: Build and verify static artifacts**

Run: `npm.cmd run build`

Expected: `dist/auto-refresh.js` exists, `dist/index.html` references `app.js?v=8`, and the build exits successfully.

### Task 4: Runtime, Browser, Responsive, and Security QA

**Files:**
- Modify: `outputs/token-pulse-dashboard.zip`
- No committed screenshots or temporary browser scripts.

**Interfaces:**
- Consumes: the completed auto-refresh feature and existing password-protected LAN server.
- Produces: verified desktop/mobile behavior and a secret-safe delivery archive.

- [ ] **Step 1: Restart the server and verify the protected LAN endpoint**

Restart `server.mjs`, confirm it listens on `0.0.0.0:4173`, and verify the current Ethernet/WLAN IPv4 address accepts TCP connections. Confirm unauthenticated `/api/health` still returns `401`.

- [ ] **Step 2: Run the complete automated suite and build**

Run:

```powershell
npm.cmd test
npm.cmd run build
```

Expected: all tests pass and the static build completes.

- [ ] **Step 3: Validate the desktop target flow with the in-app Browser**

Target flow: authenticated dashboard loads -> auto-refresh selector defaults or restores correctly -> selecting 5 seconds sends a forced refresh -> “最后更新” advances -> selecting “关闭” stops further refreshes.

Check page identity, meaningful DOM, no framework overlay, console warnings/errors, selector persistence after reload, and one screenshot outside the repository.

- [ ] **Step 4: Validate background and mobile behavior**

Use the Page Visibility transition available through the browser surface when possible; otherwise treat `canRunAutoRefresh` unit coverage as the deterministic proof and record the browser limitation. At a 390-pixel viewport, verify all interval choices are available, the control occupies its own row, there is no horizontal overflow, and manual refresh/export remain usable. Save a mobile screenshot outside the repository.

- [ ] **Step 5: Rebuild and scan the delivery ZIP**

Recreate `outputs/token-pulse-dashboard.zip` from the explicit whitelist:

```powershell
tar.exe -a -c -f outputs\token-pulse-dashboard.zip app dist lib scripts test docs server.mjs package.json README.md .env.example .gitignore
```

Verify the ZIP excludes `.env.local`, `.usage-connections.json`, `.usage-environment.json`, logs, and screenshots. Compare all locally stored API keys and the dashboard password against source, build, response, and extracted ZIP contents without printing the secrets; expected leak count is 0.

- [ ] **Step 6: Produce the QA handoff**

Report the default and selectable intervals, persistence and background behavior, tests/build results, desktop/mobile browser evidence, current LAN URL, and any remaining browser limitation. Place desktop and mobile screenshots consecutively at the end of the response.

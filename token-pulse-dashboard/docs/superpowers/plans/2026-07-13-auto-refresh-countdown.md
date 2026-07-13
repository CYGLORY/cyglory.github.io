# Token Pulse Auto Refresh Countdown Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show an accurate, drift-resistant “N 秒后刷新” countdown inside the existing automatic refresh control, with clear refreshing, paused, and disabled states.

**Architecture:** Extend the browser-safe auto-refresh policy module with pure remaining-time and label functions. Keep the real refresh timer in `app/app.js`, add one lightweight display timer that updates only the countdown node’s `textContent`, and derive every displayed value from an absolute `nextRefreshAt` timestamp.

**Tech Stack:** Browser ES modules, DOM APIs, `setTimeout`, Page Visibility API, Node.js built-in test runner, native CSS, existing Node HTTP server.

## Global Constraints

- Status priority is exactly: disabled, hidden, request in progress, scheduled countdown, initial/unscheduled refresh.
- Visible labels are exactly `已关闭`, `已暂停`, `正在刷新…`, or `N 秒后刷新`.
- Countdown values use `Math.ceil`, never become negative, and do not remain at `0 秒后刷新`.
- Per-second updates only mutate `.auto-refresh-countdown.textContent`; they do not call `renderShell()`.
- Hidden pages run neither the Usage refresh timer nor the countdown display timer.
- No countdown target or current value is written to local storage, URL state, server state, or API payloads.
- Desktop and 390-pixel mobile layouts must remain free of horizontal overflow and control movement.
- The workspace has unusable Git metadata, so implementation checkpoints cannot be committed.

---

### Task 1: Pure Countdown Policy

**Files:**
- Modify: `app/auto-refresh.js`
- Modify: `test/auto-refresh.test.mjs`

**Interfaces:**
- Produces: `remainingAutoRefreshSeconds(nextRefreshAt: number | null, now?: number): number | null`
- Produces: `autoRefreshCountdownLabel({ seconds, hidden, loading, refreshing, nextRefreshAt, now }): string`

- [ ] **Step 1: Add failing countdown tests**

Append these tests:

```js
import {
  autoRefreshCountdownLabel,
  remainingAutoRefreshSeconds,
} from "../app/auto-refresh.js";

test("countdown derives nonnegative seconds from an absolute deadline", () => {
  const now = 1_000_000;
  assert.equal(remainingAutoRefreshSeconds(now + 30_000, now), 30);
  assert.equal(remainingAutoRefreshSeconds(now + 29_001, now), 30);
  assert.equal(remainingAutoRefreshSeconds(now + 29_000, now), 29);
  assert.equal(remainingAutoRefreshSeconds(now + 1, now), 1);
  assert.equal(remainingAutoRefreshSeconds(now, now), 0);
  assert.equal(remainingAutoRefreshSeconds(now - 1_000, now), 0);
  assert.equal(remainingAutoRefreshSeconds(null, now), null);
});

test("countdown labels disabled, paused, refreshing, and scheduled states", () => {
  const base = { seconds: 30, hidden: false, loading: false, refreshing: false, nextRefreshAt: 1_030_000, now: 1_000_000 };
  assert.equal(autoRefreshCountdownLabel(base), "30 秒后刷新");
  assert.equal(autoRefreshCountdownLabel({ ...base, seconds: 0 }), "已关闭");
  assert.equal(autoRefreshCountdownLabel({ ...base, hidden: true }), "已暂停");
  assert.equal(autoRefreshCountdownLabel({ ...base, loading: true }), "正在刷新…");
  assert.equal(autoRefreshCountdownLabel({ ...base, refreshing: true }), "正在刷新…");
  assert.equal(autoRefreshCountdownLabel({ ...base, nextRefreshAt: null }), "正在刷新…");
  assert.equal(autoRefreshCountdownLabel({ ...base, nextRefreshAt: base.now }), "正在刷新…");
});
```

Merge the new imports into the existing import block rather than creating a second import from the same module.

- [ ] **Step 2: Run the focused tests and verify failure**

Run: `node --test test/auto-refresh.test.mjs`

Expected: FAIL because the two countdown exports do not exist.

- [ ] **Step 3: Implement absolute-time calculation and status formatting**

Append to `app/auto-refresh.js`:

```js
export function remainingAutoRefreshSeconds(nextRefreshAt, now = Date.now()) {
  if (!Number.isFinite(nextRefreshAt)) return null;
  return Math.max(0, Math.ceil((nextRefreshAt - now) / 1000));
}

export function autoRefreshCountdownLabel({
  seconds,
  hidden,
  loading,
  refreshing,
  nextRefreshAt,
  now = Date.now(),
}) {
  if (seconds === 0) return "已关闭";
  if (hidden) return "已暂停";
  if (loading || refreshing) return "正在刷新…";
  const remaining = remainingAutoRefreshSeconds(nextRefreshAt, now);
  return remaining > 0 ? `${remaining} 秒后刷新` : "正在刷新…";
}
```

- [ ] **Step 4: Run the focused tests and verify success**

Run: `node --test test/auto-refresh.test.mjs`

Expected: 4 auto-refresh tests pass and 0 fail.

### Task 2: Countdown Lifecycle and Local DOM Updates

**Files:**
- Modify: `app/app.js:1-90`
- Modify: `app/app.js:175-190`
- Modify: `app/app.js:365-420`
- Modify: `app/app.js:610-655`

**Interfaces:**
- Consumes: `remainingAutoRefreshSeconds` and `autoRefreshCountdownLabel` from Task 1.
- Produces: `nextRefreshAt`, `countdownTimer`, `countdownLabel()`, `updateCountdownNode()`, `clearCountdownTimer()`, and `startCountdownTimer()`.

- [ ] **Step 1: Import countdown helpers and extend state**

Add the two Task 1 exports to the existing import block. Extend `state` with:

```js
nextRefreshAt: null,
countdownTimer: null,
```

- [ ] **Step 2: Add a single status formatter for full and local renders**

```js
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
```

- [ ] **Step 3: Render the stable timer node**

Replace the static left label inside `.auto-refresh-control` with:

```js
<span class="auto-refresh-countdown" role="timer">${countdownLabel()}</span>
```

Keep `select#auto-refresh-select`, its accessible name, and all options unchanged.

- [ ] **Step 4: Add one-shot display timer management**

```js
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
```

- [ ] **Step 5: Integrate countdown cleanup with the real refresh timer**

Extend `clearAutoRefreshTimer()`:

```js
clearCountdownTimer();
updateCountdownNode();
```

In `scheduleAutoRefresh()`, keep the disabled/hidden early return. Before creating `state.autoRefreshTimer`, set the target and start the display timer:

```js
state.nextRefreshAt = Date.now() + state.autoRefreshSeconds * 1000;
startCountdownTimer();
state.autoRefreshTimer = setTimeout(/* existing automatic load */, state.autoRefreshSeconds * 1000);
```

When `loadData()` starts, the existing `clearAutoRefreshTimer()` clears the target and the subsequent `renderShell()` displays “正在刷新…”. When its active request finishes, the existing `scheduleAutoRefresh()` creates a fresh full-interval target.

- [ ] **Step 6: Verify every state transition uses the shared lifecycle**

Confirm without adding parallel timer paths:

- interval change calls `scheduleAutoRefresh()`;
- disabled interval clears both timers and shows “已关闭”;
- `visibilitychange` hidden branch calls `clearAutoRefreshTimer()` and shows “已暂停” because `document.hidden` is already true;
- visible branch calls `loadData(true, "visibility")` and shows “正在刷新…”;
- manual, filter, connection, and initial loads all reset the target through `loadData()`.

- [ ] **Step 7: Run all unit tests and syntax checks**

Run:

```powershell
npm.cmd test
node --check app\app.js
node --check app\auto-refresh.js
```

Expected: all tests pass and both syntax checks exit successfully.

### Task 3: Stable Layout, Cache Version, Documentation, and QA

**Files:**
- Modify: `app/styles.css:62-65`
- Modify: `app/index.html:15`
- Modify: `README.md:27-32`
- Modify: `outputs/token-pulse-dashboard.zip`

**Interfaces:**
- Consumes: `.auto-refresh-countdown` from Task 2.
- Produces: fixed-width timer text that does not move the interval selector or surrounding buttons.

- [ ] **Step 1: Stabilize countdown width**

Add:

```css
.auto-refresh-countdown { min-width: 74px; color: var(--muted); font-variant-numeric: tabular-nums; }
```

Keep the existing mobile full-row layout. If browser measurement shows that 74 pixels is insufficient for “正在刷新…”, increase only this minimum width until every approved state fits without movement.

- [ ] **Step 2: Bump browser cache version**

Change `/app.js?v=8` to `/app.js?v=9` in `app/index.html`.

- [ ] **Step 3: Document countdown states**

Extend the README automatic refresh section with the exact state text and state that countdown values derive from the next refresh target, pause in the background, and restart after completed manual or automatic requests.

- [ ] **Step 4: Build and run the complete test suite**

Run:

```powershell
npm.cmd test
npm.cmd run build
```

Expected: all tests pass, `dist/index.html` references `app.js?v=9`, and `dist/auto-refresh.js` contains both countdown exports.

- [ ] **Step 5: Validate desktop behavior with the in-app Browser**

Target flow: dashboard loads -> 30-second countdown visibly decreases without replacing `select#auto-refresh-select` -> choosing 5 seconds shows 5 through 1 -> refresh switches to “正在刷新…” -> completed request restarts at 5.

Record page identity, meaningful DOM, no framework overlay, console errors/warnings, a stable selector/focus check, and a desktop screenshot outside the repository.

- [ ] **Step 6: Validate disabled and mobile states**

Choose “关闭” and verify “已关闭” remains unchanged for more than five seconds. At a 390-pixel viewport, verify the timer and selector share one full-width row, page width equals viewport width, controls do not move between two adjacent countdown values, and manual refresh/export remain available. Save a mobile screenshot outside the repository and reset the temporary viewport.

- [ ] **Step 7: Validate hidden state when the browser supports it**

Attempt one Page Visibility transition. Verify “已暂停” while hidden and an immediate “正在刷新…” after returning. If the application browser again closes all tabs during the transition, stop retrying and record the limitation; unit tests and source inspection remain the deterministic evidence.

- [ ] **Step 8: Rebuild and scan the delivery ZIP**

Run:

```powershell
tar.exe -a -c -f outputs\token-pulse-dashboard.zip app dist lib scripts test docs server.mjs package.json README.md .env.example .gitignore
```

Verify the ZIP includes the updated app, dist, test, design, and plan files; excludes `.env.local`, `.usage-connections.json`, `.usage-environment.json`, logs, and screenshots; and contains none of the locally stored API keys or dashboard password.

- [ ] **Step 9: Produce the QA handoff**

Report exact state labels, test/build totals, desktop/mobile browser evidence, current LAN URL, security scan counts, and the Page Visibility browser limitation if it recurs. Place desktop and mobile screenshots consecutively at the end of the response.

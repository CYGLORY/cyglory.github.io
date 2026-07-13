import test from "node:test";
import assert from "node:assert/strict";
import {
  autoRefreshCountdownLabel,
  DEFAULT_AUTO_REFRESH_SECONDS,
  remainingAutoRefreshSeconds,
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
  const base = {
    seconds: 30,
    hidden: false,
    loading: false,
    refreshing: false,
    nextRefreshAt: 1_030_000,
    now: 1_000_000,
  };
  assert.equal(autoRefreshCountdownLabel(base), "30 秒后刷新");
  assert.equal(autoRefreshCountdownLabel({ ...base, seconds: 0 }), "已关闭");
  assert.equal(autoRefreshCountdownLabel({ ...base, hidden: true }), "已暂停");
  assert.equal(autoRefreshCountdownLabel({ ...base, loading: true }), "正在刷新…");
  assert.equal(autoRefreshCountdownLabel({ ...base, refreshing: true }), "正在刷新…");
  assert.equal(autoRefreshCountdownLabel({ ...base, nextRefreshAt: null }), "正在刷新…");
  assert.equal(autoRefreshCountdownLabel({ ...base, nextRefreshAt: base.now }), "正在刷新…");
});

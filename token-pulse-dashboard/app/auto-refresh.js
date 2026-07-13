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

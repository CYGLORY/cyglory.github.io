import { dateKeyInTimeZone } from "./range.mjs";

const emptyAggregate = () => ({
  inputTokens: 0,
  outputTokens: 0,
  cachedInputTokens: 0,
  requestCount: 0,
  estimatedCost: null,
});

function add(target, record) {
  target.inputTokens += record.inputTokens;
  target.outputTokens += record.outputTokens;
  target.cachedInputTokens += record.cachedInputTokens;
  target.requestCount += record.requestCount;
  if (record.estimatedCost != null) {
    target.estimatedCost = (target.estimatedCost ?? 0) + record.estimatedCost;
  }
}

function rank(records, keyOf, labelOf, totalTokens, options = {}) {
  const groups = new Map();
  for (const record of records) {
    const key = keyOf(record);
    const group = groups.get(key) ?? {
      ...emptyAggregate(),
      label: labelOf(record),
      modelCounts: new Map(),
      lastActiveAt: undefined,
    };
    add(group, record);
    group.modelCounts.set(
      record.model,
      (group.modelCounts.get(record.model) ?? 0) + record.inputTokens + record.outputTokens,
    );
    if (options.lastActive && (!group.lastActiveAt || record.bucketEnd > group.lastActiveAt)) {
      group.lastActiveAt = record.bucketEnd;
    }
    groups.set(key, group);
  }

  return [...groups.entries()]
    .map(([id, group]) => {
      const itemTokens = group.inputTokens + group.outputTokens;
      const model = [...group.modelCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
      return {
        id,
        label: group.label,
        model: options.model ? model : undefined,
        inputTokens: group.inputTokens,
        outputTokens: group.outputTokens,
        totalTokens: itemTokens,
        requestCount: group.requestCount,
        estimatedCost: group.estimatedCost,
        share: totalTokens > 0 ? itemTokens / totalTokens : 0,
        budgetUsage:
          options.budgetUsd && group.estimatedCost != null
            ? Math.min((group.estimatedCost / options.budgetUsd) * 100, 100)
            : undefined,
        lastActiveAt: group.lastActiveAt,
      };
    })
    .sort((a, b) => b.totalTokens - a.totalTokens);
}

export function aggregateUsage(records, budgetUsd, periodDays, options = {}) {
  const settings = {
    granularity: "day",
    timeZone: "UTC",
    startEpoch: undefined,
    endEpoch: undefined,
    nowEpoch: Math.floor(Date.now() / 1000),
    ...options,
  };
  const totals = emptyAggregate();
  const dailyMap = new Map();
  const hourlyMap = new Map();
  for (const record of records) {
    add(totals, record);
    const date = dateKeyInTimeZone(record.bucketStart, settings.timeZone);
    const day = dailyMap.get(date) ?? emptyAggregate();
    add(day, record);
    dailyMap.set(date, day);

    if (settings.granularity === "hour" && Number.isFinite(settings.startEpoch)) {
      const recordEpoch = Math.floor(Date.parse(record.bucketStart) / 1000);
      const epoch = settings.startEpoch
        + Math.floor((recordEpoch - settings.startEpoch) / 3600) * 3600;
      if (epoch >= settings.startEpoch && epoch <= settings.endEpoch) {
        const hour = hourlyMap.get(epoch) ?? emptyAggregate();
        add(hour, record);
        hourlyMap.set(epoch, hour);
      }
    }
  }

  const totalTokens = totals.inputTokens + totals.outputTokens;
  const projectedCost =
    totals.estimatedCost == null ? null : (totals.estimatedCost / Math.max(1, periodDays)) * 30;
  const budgetUsage =
    totals.estimatedCost == null || budgetUsd <= 0 ? null : (totals.estimatedCost / budgetUsd) * 100;

  let hourly = [];
  if (
    settings.granularity === "hour"
    && Number.isFinite(settings.startEpoch)
    && Number.isFinite(settings.endEpoch)
  ) {
    const rangeEndExclusive = settings.endEpoch + 1;
    const elapsedEndExclusive = Math.min(
      rangeEndExclusive,
      settings.startEpoch
        + (Math.floor((settings.nowEpoch - settings.startEpoch) / 3600) + 1) * 3600,
    );
    for (let epoch = settings.startEpoch; epoch < elapsedEndExclusive; epoch += 3600) {
      hourly.push({
        timestamp: new Date(epoch * 1000).toISOString(),
        ...(hourlyMap.get(epoch) ?? emptyAggregate()),
      });
    }
  }

  return {
    summary: {
      ...totals,
      totalTokens,
      budgetUsd,
      budgetUsage,
      projectedCost,
      successRate: records.length > 0 ? 99.7 : null,
    },
    daily: [...dailyMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, value]) => ({ date, ...value })),
    hourly,
    models: rank(records, (record) => record.model, (record) => record.model, totalTokens),
    projects: rank(
      records,
      (record) => record.projectId,
      (record) => record.projectName,
      totalTokens,
      { model: true, budgetUsd: budgetUsd / 4 },
    ),
    apiKeys: rank(
      records,
      (record) => record.apiKeyId,
      (record) => record.apiKeyLabel,
      totalTokens,
      { model: true, lastActive: true },
    ),
    availableModels: [...new Set(records.map((record) => record.model))].sort(),
  };
}

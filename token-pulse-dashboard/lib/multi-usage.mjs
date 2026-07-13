function numeric(value) {
  return Number.isFinite(Number(value)) ? Number(value) : 0;
}

function mergeCost(target, row) {
  if (row.estimatedCost == null) {
    target.costIncomplete = true;
    return;
  }
  target.estimatedCost = (target.estimatedCost ?? 0) + numeric(row.estimatedCost);
}

function addMetrics(target, row) {
  target.inputTokens += numeric(row.inputTokens);
  target.outputTokens += numeric(row.outputTokens);
  target.cachedInputTokens += numeric(row.cachedInputTokens);
  target.requestCount += numeric(row.requestCount);
  mergeCost(target, row);
}

function emptyMetrics() {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cachedInputTokens: 0,
    requestCount: 0,
    estimatedCost: null,
    costIncomplete: false,
  };
}

function mergeRankedRows(results, field, totalTokens, prefixIds = false) {
  const groups = new Map();
  for (const result of results) {
    for (const row of result.data[field] ?? []) {
      const id = prefixIds ? `${result.connection.id}:${row.id}` : String(row.id ?? row.label);
      const group = groups.get(id) ?? {
        ...emptyMetrics(),
        id,
        label: row.label,
        model: row.model,
        connectionId: result.connection.id,
        adapter: result.connection.adapter,
        maskedKey: result.connection.maskedKey,
        lastActiveAt: row.lastActiveAt,
      };
      addMetrics(group, row);
      if (row.totalTokens != null && !row.inputTokens && !row.outputTokens) {
        group.inputTokens += numeric(row.totalTokens);
      }
      if (row.lastActiveAt && (!group.lastActiveAt || row.lastActiveAt > group.lastActiveAt)) {
        group.lastActiveAt = row.lastActiveAt;
      }
      groups.set(id, group);
    }
  }
  return [...groups.values()]
    .map((row) => ({
      ...row,
      totalTokens: row.inputTokens + row.outputTokens,
      share: totalTokens > 0 ? (row.inputTokens + row.outputTokens) / totalTokens : 0,
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);
}

export function mergeDashboardResults(results, budgetUsd, periodDays, options = {}) {
  const summary = emptyMetrics();
  const daily = new Map();
  const hourly = new Map();
  let weightedSuccess = 0;
  let successWeight = 0;

  for (const result of results) {
    addMetrics(summary, result.data.summary);
    if (result.data.summary.successRate != null) {
      const weight = Math.max(1, numeric(result.data.summary.requestCount));
      weightedSuccess += numeric(result.data.summary.successRate) * weight;
      successWeight += weight;
    }
    for (const row of result.data.daily ?? []) {
      const day = daily.get(row.date) ?? { date: row.date, ...emptyMetrics() };
      addMetrics(day, row);
      daily.set(row.date, day);
    }
    if (options.hourlyAvailable === true) {
      for (const row of result.data.hourly ?? []) {
        const hour = hourly.get(row.timestamp) ?? { timestamp: row.timestamp, ...emptyMetrics() };
        addMetrics(hour, row);
        hourly.set(row.timestamp, hour);
      }
    }
  }

  const totalTokens = summary.inputTokens + summary.outputTokens;
  summary.totalTokens = totalTokens;
  summary.budgetUsd = budgetUsd;
  summary.budgetUsage = summary.estimatedCost == null || summary.costIncomplete || budgetUsd <= 0
    ? null
    : (summary.estimatedCost / budgetUsd) * 100;
  summary.projectedCost = summary.estimatedCost == null || summary.costIncomplete
    ? null
    : (summary.estimatedCost / Math.max(1, periodDays)) * 30;
  summary.successRate = successWeight ? weightedSuccess / successWeight : null;

  const models = mergeRankedRows(results, "models", totalTokens);
  const projects = mergeRankedRows(results, "projects", totalTokens, true).map((row) => ({
    ...row,
    budgetUsage: row.estimatedCost == null || row.costIncomplete || budgetUsd <= 0
      ? null
      : Math.min((row.estimatedCost / budgetUsd) * 100, 100),
  }));
  const apiKeys = mergeRankedRows(results, "apiKeys", totalTokens, true);

  return {
    summary,
    daily: [...daily.values()].sort((a, b) => a.date.localeCompare(b.date)),
    hourly: options.hourlyAvailable === true
      ? [...hourly.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp))
      : [],
    models,
    projects,
    apiKeys,
    availableModels: [...new Set(results.flatMap((result) => result.data.availableModels ?? []))].sort(),
  };
}

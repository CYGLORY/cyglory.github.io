function number(value) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

function costOf(value) {
  const actual = Number(value?.actual_cost);
  if (Number.isFinite(actual) && actual >= 0) return actual;
  const listed = Number(value?.cost);
  return Number.isFinite(listed) && listed >= 0 ? listed : null;
}

function maskApiKey(apiKey) {
  const suffix = String(apiKey ?? "").replace(/[^a-zA-Z0-9]/g, "").slice(-4).toUpperCase() || "KEY";
  return `sk-...${suffix}`;
}

function summaryFrom(source, budgetUsd, periodDays) {
  const inputTokens = number(source.input_tokens);
  const outputTokens = number(source.output_tokens);
  const cachedInputTokens = number(source.cache_read_tokens) + number(source.cache_creation_tokens);
  const estimatedCost = costOf(source);
  return {
    inputTokens,
    outputTokens,
    cachedInputTokens,
    totalTokens: number(source.total_tokens) || inputTokens + outputTokens,
    requestCount: number(source.requests),
    estimatedCost,
    budgetUsd,
    budgetUsage: estimatedCost == null || budgetUsd <= 0 ? null : (estimatedCost / budgetUsd) * 100,
    projectedCost: estimatedCost == null ? null : (estimatedCost / Math.max(1, periodDays)) * 30,
    successRate: null,
  };
}

function sumDaily(rows) {
  return rows.reduce((total, row) => ({
    input_tokens: total.input_tokens + number(row.input_tokens),
    output_tokens: total.output_tokens + number(row.output_tokens),
    cache_read_tokens: total.cache_read_tokens + number(row.cache_read_tokens),
    cache_creation_tokens: total.cache_creation_tokens + number(row.cache_write_tokens),
    total_tokens: total.total_tokens + number(row.total_tokens),
    requests: total.requests + number(row.requests),
    actual_cost: total.actual_cost + (costOf(row) ?? 0),
  }), {
    input_tokens: 0,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_creation_tokens: 0,
    total_tokens: 0,
    requests: 0,
    actual_cost: 0,
  });
}

function rankedModel(row, allTokens) {
  const inputTokens = number(row.input_tokens);
  const outputTokens = number(row.output_tokens);
  const totalTokens = number(row.total_tokens) || inputTokens + outputTokens;
  return {
    id: String(row.model || "unknown-model"),
    label: String(row.model || "unknown-model"),
    inputTokens,
    outputTokens,
    totalTokens,
    requestCount: number(row.requests),
    estimatedCost: costOf(row),
    share: allTokens > 0 ? totalTokens / allTokens : 0,
  };
}

export function adaptTokenProUsage(payload, {
  budgetUsd,
  periodDays,
  model,
  apiKey,
  connectionId = "tokenpro-api-key",
  connectionName = "TokenPro API Key",
  granularity = "day",
}) {
  const dailyRows = Array.isArray(payload.daily_usage) ? payload.daily_usage : [];
  const modelRows = Array.isArray(payload.model_stats) ? payload.model_stats : [];
  const allModels = modelRows
    .map((row) => String(row.model || "unknown-model"))
    .filter((value, index, values) => values.indexOf(value) === index)
    .sort();
  const selectedModels = model ? modelRows.filter((row) => row.model === model) : modelRows;
  const allModelTokens = selectedModels.reduce((sum, row) => sum + number(row.total_tokens), 0);
  const models = selectedModels
    .map((row) => rankedModel(row, allModelTokens))
    .sort((a, b) => b.totalTokens - a.totalTokens);

  const rangeTotal = dailyRows.length ? sumDaily(dailyRows) : payload.usage?.total ?? {};
  const selectedTotal = model && models[0]
    ? {
        input_tokens: models[0].inputTokens,
        output_tokens: models[0].outputTokens,
        total_tokens: models[0].totalTokens,
        requests: models[0].requestCount,
        actual_cost: models[0].estimatedCost,
      }
    : rangeTotal;
  const summary = summaryFrom(selectedTotal, budgetUsd, periodDays);
  const primaryModel = models[0]?.label ?? modelRows[0]?.model ?? "-";
  const keyLabel = maskApiKey(apiKey);
  const sharedRow = {
    id: connectionId,
    label: connectionName,
    model: primaryModel,
    inputTokens: summary.inputTokens,
    outputTokens: summary.outputTokens,
    totalTokens: summary.totalTokens,
    requestCount: summary.requestCount,
    estimatedCost: summary.estimatedCost,
    share: summary.totalTokens > 0 ? 1 : 0,
  };

  return {
    hourlyAvailable: false,
    data: {
      summary,
      daily: model
        ? []
        : dailyRows.map((row) => ({
            date: String(row.date).slice(0, 10),
            inputTokens: number(row.input_tokens),
            outputTokens: number(row.output_tokens),
            cachedInputTokens: number(row.cache_read_tokens) + number(row.cache_write_tokens),
            requestCount: number(row.requests),
            estimatedCost: costOf(row),
          })).sort((a, b) => a.date.localeCompare(b.date)),
      hourly: [],
      models,
      projects: [{
        ...sharedRow,
        budgetUsage:
          summary.estimatedCost == null || budgetUsd <= 0
            ? undefined
            : Math.min((summary.estimatedCost / budgetUsd) * 100, 100),
      }],
      apiKeys: [{
        ...sharedRow,
        label: `${connectionName} · ${keyLabel}`,
        connectionId,
        maskedKey: keyLabel,
        adapter: "tokenpro",
        lastActiveAt: dailyRows.at(-1)?.date ? `${String(dailyRows.at(-1).date).slice(0, 10)}T23:59:59Z` : undefined,
      }],
      availableModels: allModels,
    },
    warnings: model && granularity === "day"
      ? ["TokenPro 不提供按模型拆分的日趋势，当前趋势图已隐藏。"]
      : [],
  };
}

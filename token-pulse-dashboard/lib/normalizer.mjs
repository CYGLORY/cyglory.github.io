function dateFromEpoch(value, fallback) {
  return new Date((value ?? Math.floor(fallback.getTime() / 1000)) * 1000).toISOString();
}

function maskApiKey(id) {
  const suffix = id.replace(/[^a-zA-Z0-9]/g, "").slice(-4).toUpperCase() || "KEY";
  return `sk-...${suffix}`;
}

function normalizeResult(result, startTime, endTime) {
  const startFallback = new Date();
  startFallback.setUTCHours(0, 0, 0, 0);
  const endFallback = new Date(startFallback);
  endFallback.setUTCDate(endFallback.getUTCDate() + 1);
  const projectId = result.project_id ?? "unassigned";
  const apiKeyId = result.api_key_id ?? "unknown-key";

  return {
    bucketStart: dateFromEpoch(startTime, startFallback),
    bucketEnd: dateFromEpoch(endTime, endFallback),
    model: result.model ?? "unknown-model",
    projectId,
    projectName: projectId === "unassigned" ? "未归属项目" : projectId,
    apiKeyId,
    apiKeyLabel: maskApiKey(apiKeyId),
    inputTokens: Math.max(0, result.input_tokens ?? 0),
    outputTokens: Math.max(0, result.output_tokens ?? 0),
    cachedInputTokens: Math.max(0, result.input_cached_tokens ?? 0),
    requestCount: Math.max(0, result.num_model_requests ?? 0),
    estimatedCost: result.estimated_cost ?? result.amount?.value ?? null,
  };
}

export function normalizeUsagePage(page) {
  const records = [];
  for (const item of page.data ?? []) {
    if (Array.isArray(item.results)) {
      for (const result of item.results) {
        records.push(normalizeResult(result, item.start_time, item.end_time));
      }
    } else {
      records.push(normalizeResult(item));
    }
  }
  return records;
}

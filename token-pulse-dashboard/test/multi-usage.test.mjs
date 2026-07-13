import assert from "node:assert/strict";
import test from "node:test";
import { mergeDashboardResults } from "../lib/multi-usage.mjs";

function result(id, tokens, cost, date = "2026-07-12", adapter = "openai") {
  const summary = {
    inputTokens: tokens,
    outputTokens: tokens / 2,
    cachedInputTokens: 0,
    requestCount: 2,
    estimatedCost: cost,
    successRate: 99,
  };
  const row = { ...summary, id, label: id, model: "gpt-5", totalTokens: tokens * 1.5 };
  return {
    hourlyAvailable: adapter === "openai",
    connection: { id, name: id, adapter, maskedKey: `sk-...${id}` },
    data: {
      summary,
      daily: [{ date, ...summary }],
      hourly: [{ timestamp: `${date}T00:00:00.000Z`, ...summary }],
      models: [{ ...row, id: "gpt-5", label: "gpt-5" }],
      projects: [row],
      apiKeys: [row],
      availableModels: ["gpt-5"],
    },
  };
}

test("merges multiple connection dashboards and keeps attribution separate", () => {
  const merged = mergeDashboardResults([result("A001", 100, 1), result("B002", 200, 2)], 100, 30);
  assert.equal(merged.summary.totalTokens, 450);
  assert.equal(merged.summary.estimatedCost, 3);
  assert.equal(merged.daily.length, 1);
  assert.equal(merged.models[0].totalTokens, 450);
  assert.equal(merged.apiKeys.length, 2);
  assert.equal(merged.availableModels.length, 1);
});

test("marks aggregate cost incomplete when any connection lacks cost", () => {
  const merged = mergeDashboardResults([result("A001", 100, 1), result("B002", 200, null)], 100, 30);
  assert.equal(merged.summary.estimatedCost, 1);
  assert.equal(merged.summary.costIncomplete, true);
  assert.equal(merged.summary.budgetUsage, null);
  assert.equal(merged.summary.projectedCost, null);
});

test("merges hourly rows only when every selected connection supports them", () => {
  const openAiA = result("A001", 100, 1);
  const openAiB = result("B002", 200, 2);
  const supported = mergeDashboardResults([openAiA, openAiB], 100, 1, {
    hourlyAvailable: true,
  });
  assert.equal(supported.hourly.length, 1);
  assert.equal(
    supported.hourly[0].inputTokens,
    openAiA.data.hourly[0].inputTokens + openAiB.data.hourly[0].inputTokens,
  );

  const tokenPro = result("T003", 300, 3, "2026-07-12", "tokenpro");
  const hidden = mergeDashboardResults([openAiA, tokenPro], 100, 1, {
    hourlyAvailable: false,
  });
  assert.deepEqual(hidden.hourly, []);
});

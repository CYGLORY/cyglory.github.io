import assert from "node:assert/strict";
import test from "node:test";
import { adaptTokenProUsage } from "../lib/tokenpro.mjs";

const fixture = {
  isValid: true,
  daily_usage: [
    { date: "2026-07-10", requests: 2, input_tokens: 100, output_tokens: 40, cache_read_tokens: 10, cache_write_tokens: 5, total_tokens: 140, actual_cost: 1.2 },
    { date: "2026-07-11", requests: 3, input_tokens: 180, output_tokens: 70, cache_read_tokens: 20, cache_write_tokens: 7, total_tokens: 250, actual_cost: 1.8 },
  ],
  model_stats: [
    { model: "gpt-5", requests: 3, input_tokens: 200, output_tokens: 80, total_tokens: 280, actual_cost: 2.1 },
    { model: "gpt-4.1", requests: 2, input_tokens: 80, output_tokens: 30, total_tokens: 110, actual_cost: 0.9 },
  ],
  usage: { total: {} },
};

test("adapts TokenPro key usage without exposing the key", () => {
  const result = adaptTokenProUsage(fixture, { budgetUsd: 100, periodDays: 30, apiKey: "sk-secret-91af" });
  assert.equal(result.data.summary.totalTokens, 390);
  assert.equal(result.data.daily.length, 2);
  assert.equal(result.data.models[0].label, "gpt-5");
  assert.equal(result.data.projects[0].label, "TokenPro API Key");
  assert.equal(result.data.apiKeys[0].label, "TokenPro API Key · sk-...91AF");
  assert.equal(result.hourlyAvailable, false);
  assert.deepEqual(result.data.hourly, []);
  assert.equal(JSON.stringify(result).includes("sk-secret-91af"), false);
});

test("model filter uses model totals and hides unsplittable daily trend", () => {
  const result = adaptTokenProUsage(fixture, { budgetUsd: 100, periodDays: 30, apiKey: "sk-test", model: "gpt-4.1" });
  assert.equal(result.data.summary.totalTokens, 110);
  assert.equal(result.data.models.length, 1);
  assert.equal(result.data.daily.length, 0);
  assert.equal(result.warnings.length, 1);
});

test("hour-granularity model filters hide unsupported trends silently", () => {
  const result = adaptTokenProUsage(fixture, {
    budgetUsd: 100,
    periodDays: 1,
    apiKey: "sk-test",
    model: "gpt-4.1",
    granularity: "hour",
  });
  assert.equal(result.data.daily.length, 0);
  assert.deepEqual(result.data.hourly, []);
  assert.deepEqual(result.warnings, []);
});

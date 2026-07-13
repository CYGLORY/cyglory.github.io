import assert from "node:assert/strict";
import test from "node:test";
import { createDemoHourlyRecords, createDemoRecords } from "../lib/demo.mjs";
import { aggregateUsage } from "../lib/usage.mjs";

test("demo records are deterministic and cover all projects", () => {
  const first = createDemoRecords("2026-07-01", "2026-07-02");
  const second = createDemoRecords("2026-07-01", "2026-07-02");
  assert.deepEqual(first, second);
  assert.equal(first.length, 8);
  assert.equal(new Set(first.map((record) => record.projectId)).size, 4);
});

test("usage aggregation preserves totals and ranks descending", () => {
  const records = createDemoRecords("2026-07-01", "2026-07-07");
  const data = aggregateUsage(records, 1000, 7);
  const input = records.reduce((sum, record) => sum + record.inputTokens, 0);
  const output = records.reduce((sum, record) => sum + record.outputTokens, 0);
  assert.equal(data.summary.inputTokens, input);
  assert.equal(data.summary.totalTokens, input + output);
  assert.equal(data.daily.length, 7);
  assert.equal(data.models.length, 4);
  assert.ok(data.models[0].totalTokens >= data.models[1].totalTokens);
  assert.ok(data.summary.projectedCost > 0);
});

test("missing cost remains unavailable instead of being fabricated", () => {
  const record = { ...createDemoRecords("2026-07-01", "2026-07-01")[0], estimatedCost: null };
  const data = aggregateUsage([record], 1000, 1);
  assert.equal(data.summary.estimatedCost, null);
  assert.equal(data.summary.projectedCost, null);
  assert.equal(data.summary.budgetUsage, null);
});

test("hourly aggregation fills elapsed empty hours without adding future hours", () => {
  const startEpoch = Date.parse("2026-07-12T16:00:00Z") / 1000;
  const base = createDemoRecords("2026-07-13", "2026-07-13")[0];
  const records = [
    {
      ...base,
      bucketStart: new Date(startEpoch * 1000).toISOString(),
      bucketEnd: new Date((startEpoch + 3600) * 1000).toISOString(),
      inputTokens: 100,
      outputTokens: 10,
    },
    {
      ...base,
      bucketStart: new Date((startEpoch + 7200) * 1000).toISOString(),
      bucketEnd: new Date((startEpoch + 10800) * 1000).toISOString(),
      inputTokens: 300,
      outputTokens: 30,
    },
  ];
  const data = aggregateUsage(records, 1000, 1, {
    granularity: "hour",
    timeZone: "Asia/Shanghai",
    startEpoch,
    endEpoch: startEpoch + 86_399,
    nowEpoch: startEpoch + 2 * 3600 + 900,
  });
  assert.equal(data.hourly.length, 3);
  assert.equal(data.hourly[0].inputTokens, 100);
  assert.equal(data.hourly[1].inputTokens, 0);
  assert.equal(data.hourly[2].inputTokens, 300);
  assert.equal(data.daily[0].date, "2026-07-13");
});

test("hourly demo records are deterministic one-hour buckets", () => {
  const startEpoch = Date.parse("2026-07-12T16:00:00Z") / 1000;
  const endEpoch = startEpoch + 86_399;
  const nowEpoch = startEpoch + 3 * 3600 + 120;
  const first = createDemoHourlyRecords(startEpoch, endEpoch, nowEpoch);
  const second = createDemoHourlyRecords(startEpoch, endEpoch, nowEpoch);
  assert.deepEqual(first, second);
  assert.equal(first.length, 16);
  assert.ok(first.every((record) =>
    Date.parse(record.bucketEnd) - Date.parse(record.bucketStart) === 3_600_000));
});

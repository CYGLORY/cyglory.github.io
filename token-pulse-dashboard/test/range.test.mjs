import assert from "node:assert/strict";
import test from "node:test";
import {
  bucketWidthFor,
  dateKeyInTimeZone,
  parseRange,
  resolveExplicitDateRange,
  resolveUsageRange,
} from "../lib/range.mjs";

test("named ranges accept legacy days and reject unsupported values", () => {
  assert.equal(parseRange("today"), "today");
  assert.equal(parseRange("yesterday"), "yesterday");
  assert.equal(parseRange("7"), "7");
  assert.equal(parseRange(undefined, "90"), "90");
  assert.equal(parseRange("1"), "30");
});

test("Asia Shanghai today and yesterday resolve to timezone day boundaries", () => {
  const now = new Date("2026-07-13T01:30:00.000Z");
  const today = resolveUsageRange({ range: "today", timeZone: "Asia/Shanghai", now });
  assert.deepEqual(
    { start: today.start, end: today.end, days: today.days, granularity: today.granularity },
    { start: "2026-07-13", end: "2026-07-13", days: 1, granularity: "hour" },
  );
  assert.equal(today.startEpoch, Date.parse("2026-07-12T16:00:00.000Z") / 1000);
  assert.equal(today.endEpoch, Date.parse("2026-07-13T15:59:59.000Z") / 1000);

  const yesterday = resolveUsageRange({ range: "yesterday", timeZone: "Asia/Shanghai", now });
  assert.equal(yesterday.start, "2026-07-12");
  assert.equal(yesterday.startEpoch, Date.parse("2026-07-11T16:00:00.000Z") / 1000);
  assert.equal(yesterday.endEpoch, Date.parse("2026-07-12T15:59:59.000Z") / 1000);
});

test("multi-day ranges stay daily and bucket width follows granularity", () => {
  const range = resolveUsageRange({
    range: "7",
    timeZone: "Asia/Shanghai",
    now: new Date("2026-07-13T01:30:00Z"),
  });
  assert.equal(range.start, "2026-07-07");
  assert.equal(range.end, "2026-07-13");
  assert.equal(range.days, 7);
  assert.equal(range.granularity, "day");
  assert.equal(bucketWidthFor("hour"), "1h");
  assert.equal(bucketWidthFor("day"), "1d");
  assert.equal(dateKeyInTimeZone("2026-07-12T16:30:00Z", "Asia/Shanghai"), "2026-07-13");
  const explicit = resolveExplicitDateRange({
    start: "2026-07-01",
    end: "2026-07-02",
    timeZone: "Asia/Shanghai",
  });
  assert.equal(explicit.granularity, "day");
  assert.equal(explicit.days, 2);
});

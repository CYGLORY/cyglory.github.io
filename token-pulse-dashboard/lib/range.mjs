export const VALID_RANGES = Object.freeze(["today", "yesterday", "7", "30", "90"]);

export function parseRange(value, legacyDays) {
  const candidate = String(value ?? legacyDays ?? "30");
  return VALID_RANGES.includes(candidate) ? candidate : "30";
}

function partsAt(value, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(value));
  return Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  );
}

export function dateKeyInTimeZone(value, timeZone) {
  const { year, month, day } = partsAt(value, timeZone);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function shiftDateKey(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function zonedMidnightEpoch(dateKey, timeZone) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const utcGuess = Date.UTC(year, month - 1, day);
  const offsetAt = (epochMs) => {
    const local = partsAt(epochMs, timeZone);
    return Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      local.second,
    ) - epochMs;
  };
  let epochMs = utcGuess - offsetAt(utcGuess);
  epochMs = utcGuess - offsetAt(epochMs);
  return Math.floor(epochMs / 1000);
}

export function resolveUsageRange({ range, timeZone, now = new Date() }) {
  const normalized = parseRange(range);
  const today = dateKeyInTimeZone(now, timeZone);
  const days = normalized === "today" || normalized === "yesterday" ? 1 : Number(normalized);
  const end = normalized === "yesterday" ? shiftDateKey(today, -1) : today;
  const start = shiftDateKey(end, -(days - 1));
  return {
    range: normalized,
    start,
    end,
    days,
    granularity: normalized === "today" || normalized === "yesterday" ? "hour" : "day",
    startEpoch: zonedMidnightEpoch(start, timeZone),
    endEpoch: zonedMidnightEpoch(shiftDateKey(end, 1), timeZone) - 1,
  };
}

export function resolveExplicitDateRange({ start, end, timeZone }) {
  const days = Math.floor(
    (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000,
  ) + 1;
  return {
    range: null,
    start,
    end,
    days,
    granularity: "day",
    startEpoch: zonedMidnightEpoch(start, timeZone),
    endEpoch: zonedMidnightEpoch(shiftDateKey(end, 1), timeZone) - 1,
  };
}

export function bucketWidthFor(granularity) {
  return granularity === "hour" ? "1h" : "1d";
}

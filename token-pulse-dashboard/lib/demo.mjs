const MODELS = ["gpt-5", "gpt-4.1", "o4-mini", "gpt-4.1-mini"];
const PROJECTS = [
  { id: "project-support", name: "客服助手" },
  { id: "project-review", name: "代码审查" },
  { id: "project-search", name: "知识检索" },
  { id: "project-lab", name: "研究实验室" },
];

function hash(value) {
  let output = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    output ^= value.charCodeAt(index);
    output = Math.imul(output, 16777619);
  }
  return Math.abs(output);
}

function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

export function createDemoRecords(start, end) {
  const records = [];
  const cursor = new Date(`${start}T00:00:00Z`);
  const endDate = new Date(`${end}T00:00:00Z`);
  let dayIndex = 0;

  while (cursor <= endDate) {
    const date = isoDate(cursor);
    const next = new Date(cursor);
    next.setUTCDate(next.getUTCDate() + 1);

    PROJECTS.forEach((project, projectIndex) => {
      const model = MODELS[projectIndex];
      const noise = hash(`${date}-${project.id}`) % 90_000;
      const weekly = Math.sin((dayIndex / 7) * Math.PI * 2) * 70_000;
      const trend = dayIndex * 9_800;
      const base = 420_000 - projectIndex * 80_000 + noise + weekly + trend;
      const inputTokens = Math.max(70_000, Math.round(base));
      const outputTokens = Math.round(inputTokens * (0.36 + projectIndex * 0.035));
      const cachedInputTokens = Math.round(inputTokens * (0.18 + projectIndex * 0.04));
      const requestCount = Math.max(12, Math.round((inputTokens + outputTokens) / 5_600));
      const rate = [0.000012, 0.000009, 0.000004, 0.000003][projectIndex];

      records.push({
        bucketStart: `${date}T00:00:00.000Z`,
        bucketEnd: `${isoDate(next)}T00:00:00.000Z`,
        model,
        projectId: project.id,
        projectName: project.name,
        apiKeyId: `key-${projectIndex + 1}`,
        apiKeyLabel: `sk-...${["91AF", "2C7D", "B45E", "7D03"][projectIndex]}`,
        inputTokens,
        outputTokens,
        cachedInputTokens,
        requestCount,
        estimatedCost: Number(((inputTokens + outputTokens) * rate).toFixed(2)),
      });
    });

    cursor.setUTCDate(cursor.getUTCDate() + 1);
    dayIndex += 1;
  }

  return records;
}

export function createDemoHourlyRecords(
  startEpoch,
  endEpoch,
  nowEpoch = Math.floor(Date.now() / 1000),
) {
  const records = [];
  const endExclusive = Math.min(
    endEpoch + 1,
    startEpoch + (Math.floor((nowEpoch - startEpoch) / 3600) + 1) * 3600,
  );

  for (let epoch = startEpoch; epoch < endExclusive; epoch += 3600) {
    const timestamp = new Date(epoch * 1000).toISOString();
    PROJECTS.forEach((project, projectIndex) => {
      const model = MODELS[projectIndex];
      const noise = hash(`${timestamp}-${project.id}`) % 18_000;
      const localHour = Math.floor((epoch - startEpoch) / 3600);
      const dailyWave = Math.max(0.25, Math.sin(((localHour - 6) / 24) * Math.PI * 2) * 0.45 + 0.7);
      const base = (72_000 - projectIndex * 11_000 + noise) * dailyWave;
      const inputTokens = Math.max(8_000, Math.round(base));
      const outputTokens = Math.round(inputTokens * (0.36 + projectIndex * 0.035));
      const cachedInputTokens = Math.round(inputTokens * (0.18 + projectIndex * 0.04));
      const requestCount = Math.max(2, Math.round((inputTokens + outputTokens) / 5_600));
      const rate = [0.000012, 0.000009, 0.000004, 0.000003][projectIndex];

      records.push({
        bucketStart: timestamp,
        bucketEnd: new Date((epoch + 3600) * 1000).toISOString(),
        model,
        projectId: project.id,
        projectName: project.name,
        apiKeyId: `key-${projectIndex + 1}`,
        apiKeyLabel: `sk-...${["91AF", "2C7D", "B45E", "7D03"][projectIndex]}`,
        inputTokens,
        outputTokens,
        cachedInputTokens,
        requestCount,
        estimatedCost: Number(((inputTokens + outputTokens) * rate).toFixed(2)),
      });
    });
  }

  return records;
}

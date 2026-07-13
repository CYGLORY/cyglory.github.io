import assert from "node:assert/strict";
import test from "node:test";
import { normalizeUsagePage } from "../lib/normalizer.mjs";

test("normalizes OpenAI bucket results and masks API keys", () => {
  const records = normalizeUsagePage({
    data: [{
      start_time: 1782864000,
      end_time: 1782950400,
      results: [{
        input_tokens: 120,
        output_tokens: 30,
        input_cached_tokens: 20,
        num_model_requests: 2,
        model: "gpt-5",
        project_id: "project-alpha",
        api_key_id: "key-secret-91af",
        amount: { value: 1.25 },
      }],
    }],
  });
  assert.equal(records.length, 1);
  assert.equal(records[0].model, "gpt-5");
  assert.equal(records[0].totalTokens, undefined);
  assert.equal(records[0].apiKeyLabel, "sk-...91AF");
  assert.equal(records[0].estimatedCost, 1.25);
});

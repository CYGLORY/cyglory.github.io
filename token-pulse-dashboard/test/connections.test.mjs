import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ConnectionStore, environmentConnection, publicConnection, validateConnectionInput } from "../lib/connections.mjs";

test("validates and sanitizes connection input", () => {
  const connection = validateConnectionInput({
    name: "生产环境",
    adapter: "openai",
    baseUrl: "https://api.example.com/?secret=no",
    usagePath: "/v1/usage",
    apiKey: "sk-secret-91af",
  });
  assert.equal(connection.baseUrl, "https://api.example.com");
  assert.equal(connection.usagePath, "/v1/usage");
  assert.throws(() => validateConnectionInput({ ...connection, baseUrl: "file:///tmp/key" }));
});

test("persists file connections and only exposes masked keys", async () => {
  const directory = await mkdtemp(join(tmpdir(), "token-pulse-"));
  const filePath = join(directory, "connections.json");
  const store = new ConnectionStore(filePath, {});
  try {
    const added = await store.add({
      name: "客服机器人",
      adapter: "tokenpro",
      baseUrl: "https://tokenpro.example",
      apiKey: "sk-secret-b45e",
    });
    const exposed = publicConnection(added, "live");
    assert.equal(exposed.maskedKey, "sk-...B45E");
    assert.equal("apiKey" in exposed, false);
    assert.equal(JSON.stringify(exposed).includes("sk-secret-b45e"), false);
    assert.equal((await store.all()).length, 1);
    assert.equal((await readFile(filePath, "utf8")).includes("sk-secret-b45e"), true);
    const renamed = await store.rename(added.id, "  客服生产环境  ");
    assert.equal(renamed.name, "客服生产环境");
    assert.equal((await store.find(added.id)).name, "客服生产环境");
    await assert.rejects(store.rename(added.id, ""), { code: "invalid_connection_name" });
    await assert.rejects(store.rename("missing-id", "新名称"), { code: "connection_not_found" });
    await store.delete(added.id);
    assert.equal((await store.all()).length, 0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("environment connection supports key-free name overrides and disabling", async () => {
  const environment = {
    USAGE_API_ADAPTER: "tokenpro",
    USAGE_API_BASE_URL: "https://tokenpro.example",
    USAGE_API_KEY: "sk-env-1234",
  };
  const connection = environmentConnection(environment);
  assert.equal(connection.id, "env-default");
  assert.equal(connection.readOnly, false);
  const directory = await mkdtemp(join(tmpdir(), "token-pulse-"));
  try {
    const connectionsPath = join(directory, "connections.json");
    const overridePath = join(directory, ".usage-environment.json");
    const store = new ConnectionStore(connectionsPath, environment, overridePath);
    const renamed = await store.rename("env-default", "  新名称  ");
    assert.equal(renamed.name, "新名称");
    assert.equal((await new ConnectionStore(connectionsPath, environment, overridePath).all())[0].name, "新名称");
    const overrideText = await readFile(overridePath, "utf8");
    assert.equal(overrideText.includes(environment.USAGE_API_KEY), false);
    assert.equal(environment.USAGE_API_KEY, "sk-env-1234");
    await store.delete("env-default");
    assert.equal((await store.all()).length, 0);
    assert.equal(environment.USAGE_API_KEY, "sk-env-1234");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

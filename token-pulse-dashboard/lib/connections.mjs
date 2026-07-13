import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const ADAPTERS = new Set(["tokenpro", "openai"]);

function inputError(message) {
  const error = new Error(message);
  error.code = "invalid_connection";
  error.status = 400;
  return error;
}

export function validateConnectionName(value) {
  const name = String(value ?? "").trim();
  if (!name || name.length > 60) {
    const error = inputError("连接名称长度必须为 1-60 个字符");
    error.code = "invalid_connection_name";
    throw error;
  }
  return name;
}

export function maskApiKey(apiKey) {
  const suffix = String(apiKey ?? "").replace(/[^a-zA-Z0-9]/g, "").slice(-4).toUpperCase() || "KEY";
  return `sk-...${suffix}`;
}

export function validateConnectionInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw inputError("连接配置格式无效");
  const name = validateConnectionName(input.name);
  const adapter = String(input.adapter ?? "").trim().toLowerCase();
  const baseUrlValue = String(input.baseUrl ?? "").trim();
  const apiKey = String(input.apiKey ?? "").trim();
  const usagePathValue = String(input.usagePath ?? "").trim();

  if (!ADAPTERS.has(adapter)) throw inputError("接口类型只支持 TokenPro 或 OpenAI 兼容接口");
  if (!apiKey || apiKey.length > 500) throw inputError("API Key 不能为空且不能超过 500 个字符");
  if (!baseUrlValue || baseUrlValue.length > 500) throw inputError("服务地址不能为空且不能超过 500 个字符");

  let baseUrl;
  try {
    baseUrl = new URL(baseUrlValue);
  } catch {
    throw inputError("服务地址格式无效");
  }
  if (!["http:", "https:"].includes(baseUrl.protocol) || baseUrl.username || baseUrl.password) {
    throw inputError("服务地址必须是 http 或 https 地址，且不能包含凭据");
  }
  baseUrl.pathname = baseUrl.pathname.replace(/\/$/, "");
  baseUrl.search = "";
  baseUrl.hash = "";

  let usagePath;
  if (adapter === "openai") {
    usagePath = usagePathValue || "/v1/organization/usage/completions";
    if (!usagePath.startsWith("/") || usagePath.length > 300 || usagePath.includes("?") || usagePath.includes("#")) {
      throw inputError("Usage 路径必须以 / 开头，且不能包含查询参数或片段");
    }
  }

  return {
    name,
    adapter,
    baseUrl: baseUrl.toString().replace(/\/$/, ""),
    ...(usagePath ? { usagePath } : {}),
    apiKey,
  };
}

export function publicConnection(connection, status) {
  return {
    id: connection.id,
    name: connection.name,
    adapter: connection.adapter,
    baseUrl: connection.baseUrl,
    ...(connection.usagePath ? { usagePath: connection.usagePath } : {}),
    maskedKey: maskApiKey(connection.apiKey),
    source: connection.source ?? "file",
    readOnly: Boolean(connection.readOnly),
    createdAt: connection.createdAt,
    status: status ?? "configured",
  };
}

export function environmentConnection(environment = process.env, override = {}) {
  const baseUrl = environment.USAGE_API_BASE_URL?.trim();
  const apiKey = environment.USAGE_API_KEY?.trim();
  if (!baseUrl || !apiKey) return null;
  const adapter = environment.USAGE_API_ADAPTER === "tokenpro" ? "tokenpro" : "openai";
  return {
    id: "env-default",
    name: override.name || environment.USAGE_CONNECTION_NAME?.trim() || "默认连接",
    adapter,
    baseUrl: baseUrl.replace(/\/$/, ""),
    ...(adapter === "openai"
      ? { usagePath: environment.USAGE_API_PATH || "/v1/organization/usage/completions" }
      : {}),
    apiKey,
    source: "environment",
    readOnly: false,
    createdAt: null,
  };
}

export class ConnectionStore {
  constructor(filePath, environment = process.env, environmentFilePath = join(dirname(filePath), ".usage-environment.json")) {
    this.filePath = filePath;
    this.environment = environment;
    this.environmentFilePath = environmentFilePath;
  }

  async fileConnections() {
    if (!existsSync(this.filePath)) return [];
    const parsed = JSON.parse(await readFile(this.filePath, "utf8"));
    if (!Array.isArray(parsed)) throw new Error("本地连接文件格式无效");
    return parsed.map((item) => ({ ...validateConnectionInput(item), id: item.id, createdAt: item.createdAt }));
  }

  async environmentOverride() {
    if (!existsSync(this.environmentFilePath)) return {};
    const parsed = JSON.parse(await readFile(this.environmentFilePath, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("环境连接覆盖文件格式无效");
    }
    return {
      ...(parsed.name != null ? { name: validateConnectionName(parsed.name) } : {}),
      ...(parsed.disabled === true ? { disabled: true } : {}),
    };
  }

  async all() {
    const override = await this.environmentOverride();
    const environment = override.disabled ? null : environmentConnection(this.environment, override);
    return [...(environment ? [environment] : []), ...await this.fileConnections()];
  }

  async find(id) {
    return (await this.all()).find((connection) => connection.id === id);
  }

  async add(input) {
    const validated = validateConnectionInput(input);
    const connections = await this.fileConnections();
    const connection = {
      id: randomUUID(),
      ...validated,
      createdAt: new Date().toISOString(),
    };
    await this.save([...connections, connection]);
    return connection;
  }

  async delete(id) {
    if (id === "env-default") {
      if (!environmentConnection(this.environment)) {
        const error = inputError("连接不存在");
        error.code = "connection_not_found";
        error.status = 404;
        throw error;
      }
      const override = await this.environmentOverride();
      await this.saveEnvironmentOverride({ ...override, disabled: true });
      return;
    }
    const connections = await this.fileConnections();
    const next = connections.filter((connection) => connection.id !== id);
    if (next.length === connections.length) {
      const error = inputError("连接不存在");
      error.code = "connection_not_found";
      error.status = 404;
      return Promise.reject(error);
    }
    await this.save(next);
  }

  async rename(id, value) {
    if (id === "env-default") {
      const environment = environmentConnection(this.environment);
      if (!environment) {
        const error = inputError("连接不存在");
        error.code = "connection_not_found";
        error.status = 404;
        throw error;
      }
      const name = validateConnectionName(value);
      const override = await this.environmentOverride();
      await this.saveEnvironmentOverride({ ...override, name, disabled: false });
      return { ...environment, name };
    }
    const name = validateConnectionName(value);
    const connections = await this.fileConnections();
    const index = connections.findIndex((connection) => connection.id === id);
    if (index < 0) {
      const error = inputError("连接不存在");
      error.code = "connection_not_found";
      error.status = 404;
      throw error;
    }
    const connection = { ...connections[index], name };
    connections[index] = connection;
    await this.save(connections);
    return connection;
  }

  async save(connections) {
    await mkdir(dirname(this.filePath), { recursive: true });
    const temporary = `${this.filePath}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(connections, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    await rename(temporary, this.filePath);
  }

  async saveEnvironmentOverride(override) {
    await mkdir(dirname(this.environmentFilePath), { recursive: true });
    const temporary = `${this.environmentFilePath}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(override, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    await rename(temporary, this.environmentFilePath);
  }
}

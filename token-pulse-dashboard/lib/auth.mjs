import { createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "token_pulse_session";

export function deriveSessionToken(password) {
  return createHmac("sha256", String(password)).update("token-pulse-dashboard-session-v1").digest("base64url");
}

export function safeEqual(left, right) {
  const leftBuffer = Buffer.from(String(left ?? ""));
  const rightBuffer = Buffer.from(String(right ?? ""));
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

export function parseCookies(header) {
  const cookies = {};
  for (const part of String(header ?? "").split(";")) {
    const separator = part.indexOf("=");
    if (separator <= 0) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }
  return cookies;
}

export function createSessionCookie(token, maxAgeSeconds = 7 * 24 * 60 * 60) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}`;
}

export function clearSessionCookie() {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
}

export function sanitizeReturnTo(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/";
  try {
    const parsed = new URL(value, "http://token-pulse.local");
    if (parsed.origin !== "http://token-pulse.local") return "/";
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/";
  }
}

export class LoginLimiter {
  constructor({ maxFailures = 5, windowMs = 10 * 60_000, now = () => Date.now() } = {}) {
    this.maxFailures = maxFailures;
    this.windowMs = windowMs;
    this.now = now;
    this.failures = new Map();
  }

  status(key) {
    const entry = this.failures.get(key);
    if (!entry) return { blocked: false, retryAfterSeconds: 0 };
    const elapsed = this.now() - entry.startedAt;
    if (elapsed >= this.windowMs) {
      this.failures.delete(key);
      return { blocked: false, retryAfterSeconds: 0 };
    }
    return {
      blocked: entry.count >= this.maxFailures,
      retryAfterSeconds: Math.max(1, Math.ceil((this.windowMs - elapsed) / 1000)),
    };
  }

  recordFailure(key) {
    const current = this.status(key);
    if (current.blocked) return current;
    const entry = this.failures.get(key) ?? { count: 0, startedAt: this.now() };
    entry.count += 1;
    this.failures.set(key, entry);
    return this.status(key);
  }

  clear(key) {
    this.failures.delete(key);
  }
}

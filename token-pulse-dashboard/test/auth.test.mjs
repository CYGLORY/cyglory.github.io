import assert from "node:assert/strict";
import test from "node:test";
import {
  LoginLimiter,
  SESSION_COOKIE,
  clearSessionCookie,
  createSessionCookie,
  deriveSessionToken,
  parseCookies,
  safeEqual,
  sanitizeReturnTo,
} from "../lib/auth.mjs";

test("derives stable sessions and compares secrets safely", () => {
  const token = deriveSessionToken("strong-password");
  assert.equal(token, deriveSessionToken("strong-password"));
  assert.notEqual(token, deriveSessionToken("different-password"));
  assert.equal(safeEqual(token, token), true);
  assert.equal(safeEqual(token, `${token}x`), false);
});

test("creates and parses HttpOnly session cookies", () => {
  const token = deriveSessionToken("strong-password");
  const cookie = createSessionCookie(token);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.equal(parseCookies(`${SESSION_COOKIE}=${token}; theme=light`)[SESSION_COOKIE], token);
  assert.match(clearSessionCookie(), /Max-Age=0/);
});

test("only permits same-origin relative return targets", () => {
  assert.equal(sanitizeReturnTo("/api-keys?days=7#top"), "/api-keys?days=7#top");
  assert.equal(sanitizeReturnTo("https://evil.example"), "/");
  assert.equal(sanitizeReturnTo("//evil.example/path"), "/");
  assert.equal(sanitizeReturnTo("/\\evil.example"), "/");
});

test("blocks repeated failures for the configured window", () => {
  let now = 1_000;
  const limiter = new LoginLimiter({ maxFailures: 2, windowMs: 10_000, now: () => now });
  assert.equal(limiter.recordFailure("client").blocked, false);
  assert.equal(limiter.recordFailure("client").blocked, true);
  assert.equal(limiter.status("client").retryAfterSeconds, 10);
  now += 10_001;
  assert.equal(limiter.status("client").blocked, false);
  limiter.recordFailure("client");
  limiter.clear("client");
  assert.equal(limiter.status("client").blocked, false);
});

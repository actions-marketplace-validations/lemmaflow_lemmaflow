import assert from "node:assert/strict";
import test from "node:test";
import { looksLikeKey, normalizeKey } from "../src/commands/login.js";

test("normalizeKey strips what a real paste drags in", () => {
  const key = "lfk_ad4533d41f7ae9539d0f90be1e090a5b4a528ea8";
  // Bracketed-paste escapes the terminal wraps around pasted text.
  assert.equal(normalizeKey(`\x1b[200~${key}\x1b[201~`), key);
  assert.equal(normalizeKey(`  ${key}\r\n`), key);
  assert.equal(normalizeKey(`"${key}"`), key);
  assert.equal(normalizeKey(`'${key}'`), key);
  // Copied out of an Authorization header rather than the auth page.
  assert.equal(normalizeKey(`Bearer ${key}`), key);
  assert.equal(normalizeKey(`"Bearer ${key}"`), key);
});

test("normalizeKey survives no input at all", () => {
  assert.equal(normalizeKey(undefined), "");
  assert.equal(normalizeKey(null), "");
  assert.equal(normalizeKey(""), "");
});

test("looksLikeKey accepts real keys and rejects the near misses", () => {
  assert.equal(looksLikeKey("lfk_ad4533d41f7ae9539d0f90be1e090a5b4a528ea8"), true);
  assert.equal(looksLikeKey(""), false);
  assert.equal(looksLikeKey("lfk_"), false);
  assert.equal(looksLikeKey("lfk_short"), false);
  assert.equal(looksLikeKey("sk-1234567890abcdef"), false);
});

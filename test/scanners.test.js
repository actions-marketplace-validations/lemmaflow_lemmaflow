import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { luhnValid, verhoeffValid, isSecretPlaceholder } from "../src/scanners/patterns.js";
import { runScan, trustScore, grade, shouldFail } from "../src/engine.js";

/* ------------------------------------------------------------------ */
/* Checksums                                                            */
/* ------------------------------------------------------------------ */

describe("checksums", () => {
  it("luhn accepts a valid test card and rejects a mutation", () => {
    assert.equal(luhnValid("4111111111111111"), true);
    assert.equal(luhnValid("4111111111111112"), false);
  });

  it("verhoeff validates its own check digit", () => {
    // 236-712-390-71 is the canonical Verhoeff example (payload 2367123907 + check 1... use known valid: appending correct digit)
    assert.equal(verhoeffValid("2363"), true); // 236 + check digit 3 (standard example)
    assert.equal(verhoeffValid("2364"), false);
  });

  it("secret placeholders are filtered", () => {
    assert.equal(isSecretPlaceholder("your-api-key-here"), true);
    assert.equal(isSecretPlaceholder("${API_KEY}"), true);
    assert.equal(isSecretPlaceholder("process.env.KEY"), true);
    assert.equal(isSecretPlaceholder("q9K2m8Xv31LpZr77aa"), false);
  });
});

/* ------------------------------------------------------------------ */
/* End-to-end scan on a synthetic repo                                  */
/* ------------------------------------------------------------------ */

const fixture = mkdtempSync(path.join(tmpdir(), "lemmaflow-fixture-"));
after(() => rmSync(fixture, { recursive: true, force: true }));

function seedFixture() {
  mkdirSync(path.join(fixture, "src"), { recursive: true });
  mkdirSync(path.join(fixture, "db"), { recursive: true });

  // All values below are SYNTHETIC — Luhn-valid test card, sample-range data.
  writeFileSync(
    path.join(fixture, "src", "users.js"),
    [
      'const supportEmail = "rakesh.sharma@gmailexample-corp.in";',
      'const card = "4111 1111 1111 1111"; // test card, Luhn-valid',
      'console.log("user email:", email, password);',
      'const STRIPE_KEY = "sk_live_abcdefghij1234567890";',
      "fetch('http://api.thirdparty.example-live.io/v1/users');",
      'localStorage.setItem("auth_token", token);',
    ].join("\n"),
  );
  writeFileSync(
    path.join(fixture, "src", "signup.html"),
    [
      '<input type="email" name="email" required />',
      '<input type="checkbox" name="marketing_consent" checked /> subscribe to marketing',
      '<script src="https://www.googletagmanager.com/gtag/js"></script>',
    ].join("\n"),
  );
  writeFileSync(
    path.join(fixture, "db", "schema.sql"),
    ["create table users (", "  email text,", "  phone text,", "  deleted_at timestamptz", ");"].join("\n"),
  );
  writeFileSync(path.join(fixture, ".env"), "DATABASE_URL=postgres://u:p@localhost/db\n");
  // No .gitignore on purpose — that is itself a finding.
}

seedFixture();
const result = runScan(fixture);

describe("runScan on the synthetic repo", () => {
  it("finds the committed live secret as critical", () => {
    const f = result.findings.find((x) => x.check === "secrets.stripe-live-key");
    assert.ok(f, "stripe key not found");
    assert.equal(f.severity, "critical");
    assert.ok(!f.snippet.includes("sk_live_abcdefghij1234567890"), "snippet must be redacted");
  });

  it("finds the Luhn-valid card number", () => {
    assert.ok(result.findings.some((x) => x.check === "pii.credit-card"));
  });

  it("finds PII flowing into logs", () => {
    assert.ok(result.findings.some((x) => x.check === "privacy.pii-in-logs"));
  });

  it("finds the pre-checked consent box and the tracker", () => {
    assert.ok(result.findings.some((x) => x.check === "gdpr.pre-checked-consent"));
    assert.ok(result.findings.some((x) => x.check === "privacy.third-party-tracker"));
  });

  it("flags the un-ignored .env and the schema with no retention lifecycle", () => {
    assert.ok(result.findings.some((x) => x.check === "secrets.env-not-ignored"));
    assert.ok(result.findings.some((x) => x.check === "retention.no-lifecycle"));
  });

  it("collects GDPR structural gaps because the repo collects PII", () => {
    assert.ok(result.findings.some((x) => x.check === "gdpr.no-privacy-notice"));
    assert.ok(result.findings.some((x) => x.check === "gdpr.no-deletion-path"));
  });

  it("scores this repo as not production ready", () => {
    assert.ok(result.score < 75, `expected a poor score, got ${result.score}`);
    assert.ok(["C", "D", "F"].includes(result.grade.letter));
  });

  it("respects --checks subsetting", () => {
    const piiOnly = runScan(fixture, { checks: ["pii"] });
    assert.ok(piiOnly.findings.every((f) => f.check.startsWith("pii.")));
  });
});

describe("scoring & CI gate", () => {
  it("repeats of one check decay instead of zeroing the score", () => {
    const one = trustScore([{ check: "a", severity: "critical" }]);
    const many = trustScore(Array.from({ length: 50 }, () => ({ check: "a", severity: "critical" })));
    assert.equal(one, 85);
    assert.ok(many >= 70, `50 repeats of one check should cost ~2x one, got ${many}`);
  });

  it("clean repo grades A", () => {
    assert.equal(grade(100).letter, "A");
  });

  it("shouldFail respects the threshold", () => {
    const r = { findings: [{ severity: "high" }] };
    assert.equal(shouldFail(r, "high"), true);
    assert.equal(shouldFail(r, "critical"), false);
    assert.equal(shouldFail(r, null), false);
  });
});

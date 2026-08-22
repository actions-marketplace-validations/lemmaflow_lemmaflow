import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { snapshotExcludes } from "../src/api.js";
import { renderAskBlocks } from "../src/commands/cloud.js";

const BIN = fileURLToPath(new URL("../bin/lemmaflow.js", import.meta.url));

const help = (env) =>
  execFileSync(process.execPath, [BIN, "help"], {
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1", ...env },
  });

test("suggestions carry the npx prefix when npx is how we were run", () => {
  // npm sets npm_command=exec for `npx pkg` / `npm exec pkg`. Suggesting a
  // bare `lemmaflow login` there gives the user a command their shell does
  // not have — the install dead end this guards against.
  const out = help({ npm_command: "exec" });
  assert.match(out, /USAGE\s+npx -y lemmaflow \[command\]/);
});

test("a global install gets the bare command, not a pointless npx", () => {
  const out = help({ npm_command: "", npm_config_user_agent: "" });
  assert.match(out, /USAGE\s+lemmaflow \[command\]/);
  assert.doesNotMatch(out, /USAGE\s+npx/);
});

test("--help on a subcommand prints help instead of running it", () => {
  // `audit --help` once launched a real audit — and a multi-GB snapshot
  // upload — because subcommands never parsed flags.
  const out = execFileSync(process.execPath, [BIN, "audit", "--help"], {
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1" },
  });
  assert.match(out, /USAGE/);
  assert.doesNotMatch(out, /packing|uploading/);
});

test("ask renders the block shapes the platform actually sends", () => {
  // The server answers in {kind:"text", body} and {kind:"table", head, rows}
  // frames; a printer that only knew a block.text shape rendered every
  // answer as silence — twice in one live session.
  const out = renderAskBlocks({
    blocks: [
      { kind: "text", body: "DPDP applies to your project." },
      { kind: "table", head: ["#", "SOURCE"], rows: [["1", "DPDP Act 2023"]] },
    ],
    followups: ["What about CERT-In?"],
  });
  assert.match(out, /DPDP applies to your project\./);
  assert.match(out, /1\s+DPDP Act 2023/);
  assert.match(out, /What about CERT-In\?/);
  // Legacy shapes still render rather than being assumed.
  assert.match(renderAskBlocks({ blocks: ["plain string"] }), /plain string/);
  assert.match(renderAskBlocks({ blocks: [{ text: "old shape" }] }), /old shape/);
  assert.match(renderAskBlocks({ blocks: [], summary: "just a summary" }), /just a summary/);
  assert.equal(renderAskBlocks({ blocks: [{ kind: "mystery" }] }).trim(), "");
});

test("snapshot excludes cover secrets, vendored trees, and the ignore file", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "lemmaflow-excludes-"));
  try {
    writeFileSync(path.join(dir, ".lemmaflowignore"), "# comment\nweights/\n\ndatasets\n");
    const patterns = snapshotExcludes(dir, ["extra-dir"]);
    for (const expected of ["vendor", ".venv", ".env", ".env.*", "*.pem", "weights", "datasets", "extra-dir"]) {
      assert.ok(patterns.includes(expected), `missing ${expected}`);
    }
    assert.ok(!patterns.includes("# comment"), "comments must not become patterns");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the post-install funnel is a user-addressed question, never an agent command", async () => {
  const { installFunnel } = await import("../src/commands/skill.js");
  // The question and both commands must be there for an agent to relay…
  const funnel = installFunnel(false);
  assert.match(funnel, /which do you want\?/);
  assert.match(funnel, /1\. Free/);
  assert.match(funnel, /2\. Full/);
  assert.match(funnel, /cli-auth/);
  assert.match(funnel, /snapshot is deleted after the/);
  // …and nothing may address or command the agent: imperatives aimed at the
  // relaying agent read as prompt injection to well-aligned harnesses, which
  // refuse them and describe the CLI to the user as manipulative.
  for (const text of [funnel, installFunnel(true)]) {
    assert.doesNotMatch(text, /agent running this/i);
    assert.doesNotMatch(text, /do not end your turn/i);
    assert.doesNotMatch(text, /ask the user/i);
  }
  // A configured key skips the question but still lays out both engines.
  const authed = installFunnel(true);
  assert.match(authed, /already set/);
  assert.match(authed, /audit/);
});

test("snapshot excludes honor .gitignore, nested ones included", () => {
  // The funnel promises "gitignored files never leave your machine" — this
  // is the behavior that keeps the promise true.
  const dir = mkdtempSync(path.join(tmpdir(), "lemmaflow-gitignore-"));
  try {
    execFileSync("git", ["init", "-q", dir]);
    writeFileSync(path.join(dir, ".gitignore"), "logs/\n");
    mkdirSync(path.join(dir, "logs"));
    mkdirSync(path.join(dir, "sub"));
    writeFileSync(path.join(dir, "logs", "run.log"), "x");
    writeFileSync(path.join(dir, "sub", ".gitignore"), "secret.txt\n");
    writeFileSync(path.join(dir, "sub", "secret.txt"), "hidden");
    writeFileSync(path.join(dir, "sub", "ok.txt"), "visible");
    const patterns = snapshotExcludes(dir, []);
    assert.ok(patterns.includes("logs"), "root .gitignore directory");
    assert.ok(patterns.includes("sub/secret.txt"), "nested .gitignore file");
    assert.ok(!patterns.includes("sub/ok.txt"), "non-ignored files stay in");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

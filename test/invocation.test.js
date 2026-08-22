import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { snapshotExcludes } from "../src/api.js";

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

test("the post-install funnel addresses whoever is actually reading it", async () => {
  const { installFunnel } = await import("../src/commands/skill.js");
  // Agents summarize install output and drop marketing prose — the funnel
  // survives only as an explicit instruction with the question to relay.
  const agent = installFunnel(false);
  assert.match(agent, /for the agent running this install/);
  assert.match(agent, /do not end your turn/);
  assert.match(agent, /Reply 1 or 2/);
  assert.match(agent, /cli-auth/);
  // A human at a TTY gets options to act on directly, not agent instructions.
  const human = installFunnel(true);
  assert.match(human, /Two ways to run it/);
  assert.doesNotMatch(human, /agent running this install/);
  // A configured key is not the end of the funnel either — an agent still
  // needs a next step, just without the free-or-full question.
  const authedAgent = installFunnel(false, true);
  assert.match(authedAgent, /do not end your turn/);
  assert.match(authedAgent, /scan --json/);
  assert.doesNotMatch(authedAgent, /Reply 1 or 2/);
  assert.match(installFunnel(true, true), /already set/);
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

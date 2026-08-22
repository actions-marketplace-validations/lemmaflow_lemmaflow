import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

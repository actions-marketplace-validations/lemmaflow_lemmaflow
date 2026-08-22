import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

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

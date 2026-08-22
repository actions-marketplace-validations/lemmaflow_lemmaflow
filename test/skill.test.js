import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { skill } from "../src/commands/skill.js";

/** Run an install inside a throwaway directory and hand back its path. */
async function installIn(seed, args = []) {
  const dir = mkdtempSync(path.join(tmpdir(), "lemmaflow-skill-"));
  const cwd = process.cwd();
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = () => true; // the installer narrates; tests don't need it
  try {
    if (seed) writeFileSync(path.join(dir, "AGENTS.md"), seed);
    process.chdir(dir);
    for (const _ of [0, 1]) await skill(args); // twice: installing must be idempotent
  } finally {
    process.chdir(cwd);
    process.stdout.write = write;
  }
  return dir;
}

const read = (dir, f) => readFileSync(path.join(dir, f), "utf8");

test("install lands the skill and points AGENTS.md at it", async () => {
  const dir = await installIn(null);
  try {
    // Claude Code's own location.
    assert.match(read(dir, ".claude/skills/lemmaflow/SKILL.md"), /^---\nname: lemmaflow/);
    // Codex and friends never look inside .claude/ — they read AGENTS.md.
    const agents = read(dir, "AGENTS.md");
    assert.match(agents, /\.claude\/skills\/lemmaflow\/SKILL\.md/);
    assert.equal(agents.split("<!-- lemmaflow:start -->").length - 1, 1, "one block, not one per run");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an existing AGENTS.md keeps everything it already said", async () => {
  const seed = "# AGENTS.md\n\n## Build\n\nRun `npm run dev`.\n";
  const dir = await installIn(seed);
  try {
    const agents = read(dir, "AGENTS.md");
    assert.match(agents, /## Build\n\nRun `npm run dev`\./);
    assert.equal(agents.split("<!-- lemmaflow:start -->").length - 1, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--no-agents installs the skill and leaves AGENTS.md alone", async () => {
  const dir = await installIn(null, ["install", "--no-agents"]);
  try {
    assert.ok(read(dir, ".claude/skills/lemmaflow/SKILL.md"));
    assert.throws(() => read(dir, "AGENTS.md"), /ENOENT/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

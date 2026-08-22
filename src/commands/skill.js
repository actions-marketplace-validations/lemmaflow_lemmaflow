/**
 * `lemmaflow skill` — ship the skill into a project (or globally) so the
 * coding agent already in the repo can run the whole engine itself.
 *
 * Two surfaces, because agents disagree on where instructions live:
 *
 * - `.claude/skills/lemmaflow/SKILL.md` — Claude Code loads this on its own.
 * - `AGENTS.md` — the cross-agent convention Codex, Cursor and friends read.
 *   They never look inside `.claude/`, so installing only there left them
 *   reporting "no skill directory found" after a successful install.
 *
 * AGENTS.md gets a short pointer between markers, not the whole skill: the
 * body stays in one file, and re-running replaces the block instead of
 * stacking copies.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { accent, bold, canPrompt, cmd, dim, ok, step } from "../ui.js";

const SKILL_DIR = fileURLToPath(new URL("../../skills/lemmaflow", import.meta.url));
const SKILL_REL = ".claude/skills/lemmaflow/SKILL.md";
const START = "<!-- lemmaflow:start -->";
const END = "<!-- lemmaflow:end -->";

function pointerBlock() {
  return [
    START,
    "## Lemmaflow — trust engine for production software",
    "",
    "When asked to make this project production ready, or to check it for PII,",
    "leaked secrets, privacy/GDPR gaps or missing data retention: read",
    `\`${SKILL_REL}\` and follow it. The free checks run locally, no account.`,
    "",
    "```bash",
    cmd("scan --json"),
    "```",
    END,
  ].join("\n");
}

/** Insert or refresh the pointer block. Idempotent, and never touches the rest. */
function pointAgentsFile(dir) {
  const file = path.join(dir, "AGENTS.md");
  const block = pointerBlock();
  const existed = existsSync(file);
  const body = existed ? readFileSync(file, "utf8") : "";

  const start = body.indexOf(START);
  const end = body.indexOf(END);
  let next;
  if (start !== -1 && end !== -1) next = `${body.slice(0, start)}${block}${body.slice(end + END.length)}`;
  else if (body.trim()) next = `${body.trimEnd()}\n\n${block}\n`;
  else next = `# AGENTS.md\n\n${block}\n`;

  if (next === body) return { file, changed: false, existed };
  writeFileSync(file, next);
  return { file, changed: true, existed };
}

export async function skill(args) {
  const sub = args.find((a) => !a.startsWith("--")) ?? "install";

  if (sub === "show") {
    process.stdout.write(readFileSync(path.join(SKILL_DIR, "SKILL.md"), "utf8"));
    return;
  }

  if (sub !== "install") {
    throw new Error(`usage: ${cmd("skill [install|show] [--global] [--no-agents]")}`);
  }

  const global = args.includes("--global");
  const root = global ? homedir() : process.cwd();
  const target = path.join(root, ".claude", "skills", "lemmaflow");

  const existed = existsSync(target);
  mkdirSync(path.dirname(target), { recursive: true });
  cpSync(SKILL_DIR, target, { recursive: true });
  ok(`${existed ? "updated" : "installed"} the skill at ${dim(target)}`);
  step(`Claude Code loads it automatically — try: ${accent('"make this app production ready"')}`);

  // A home-directory AGENTS.md is not a thing any agent reads, so --global
  // stays Claude-only.
  if (!global && !args.includes("--no-agents")) {
    const { file, changed, existed: had } = pointAgentsFile(root);
    if (changed) {
      ok(`${had ? "updated" : "created"} ${dim(file)}`);
      step("Codex, Cursor and anything else that reads AGENTS.md now find it too");
    } else {
      step(`${dim(file)} already points at the skill`);
    }
  }

  const { apiKey } = await import("../config.js");
  if (!apiKey()) {
    // The interactive form only exists where a keyboard does; agent panes and
    // CI get the one-liner they can actually run.
    step(
      canPrompt()
        ? `unlock the AI audit now (one-time): ${accent(cmd("login"))}`
        : `unlock the AI audit (one-time, in your own terminal): ${accent(cmd("login --key lfk_…"))}`,
    );
  }

  // Only worth saying inside a repository — elsewhere it is advice about a
  // command the user cannot run.
  if (!global && existsSync(path.join(root, ".git"))) {
    step(`commit ${bold(".claude/skills/lemmaflow/")} and ${bold("AGENTS.md")} so your team's agents get it`);
  }
}

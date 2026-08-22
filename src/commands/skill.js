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
import { authUrl } from "../config.js";
import { accent, bold, cmd, dim, ok, step, warn } from "../ui.js";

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

  // Agents often run with the home directory as cwd. Writing a project file
  // there pollutes the user's profile and helps nobody, so treat it as the
  // global install it effectively is.
  const atHome = path.resolve(process.cwd()) === path.resolve(homedir());
  const global = args.includes("--global") || atHome;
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

  if (atHome && !args.includes("--global")) {
    warn("installed globally — this ran from your home directory, not a project");
    step(`run it inside a repository to point that project's ${bold("AGENTS.md")} at the skill too`);
  }

  // The install is the top of the funnel: whoever just ran it is deciding
  // right now which engine they want, so lay both out with the setup step
  // spelled in full. `login` on its own walks the user through the key —
  // handing them `--key lfk_…` presumes a key they do not have yet.
  const { apiKey } = await import("../config.js");
  if (!apiKey()) {
    process.stdout.write(
      [
        "",
        `  ${bold("Two ways to run it. Pick one:")}`,
        "",
        `  ${bold("1. Free")} — five local checks: PII, secrets, privacy, GDPR basics, retention.`,
        `     ${dim("No account, nothing leaves this machine. Works right now:")}`,
        `     ${accent(cmd("scan"))}`,
        "",
        `  ${bold("2. Full")} — adds the AI audit: an agent reads your code against a regulatory`,
        `     ${dim("register and cites instrument, file and line for every finding.")}`,
        `     ${dim(".env and gitignored files never leave your machine; the uploaded")}`,
        `     ${dim("snapshot is deleted after the audit.")}`,
        `     ${dim("Free key, one time, every project. In your own terminal, run:")}`,
        `     ${accent(cmd("login"))}`,
        `     ${dim(`it walks you through ${authUrl()} — sign in, paste the key it shows`)}`,
        "",
      ].join("\n"),
    );
  }

  // Only worth saying inside a repository — elsewhere it is advice about a
  // command the user cannot run.
  if (!global && existsSync(path.join(root, ".git"))) {
    step(`commit ${bold(".claude/skills/lemmaflow/")} and ${bold("AGENTS.md")} so your team's agents get it`);
  }
}

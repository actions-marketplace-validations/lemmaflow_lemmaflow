/**
 * `lemmaflow skill` — ship the Claude skill into a project (or globally),
 * so Claude Code / any SKILL.md-aware agent can run the whole engine itself.
 */
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { accent, bold, canPrompt, cmd, dim, ok, step } from "../ui.js";

const SKILL_DIR = fileURLToPath(new URL("../../skills/lemmaflow", import.meta.url));

export async function skill(args) {
  const sub = args.find((a) => !a.startsWith("--")) ?? "install";

  if (sub === "show") {
    process.stdout.write(readFileSync(path.join(SKILL_DIR, "SKILL.md"), "utf8"));
    return;
  }

  if (sub !== "install") {
    throw new Error(`usage: ${cmd("skill [install|show] [--global]")}`);
  }

  const global = args.includes("--global");
  const target = global
    ? path.join(homedir(), ".claude", "skills", "lemmaflow")
    : path.join(process.cwd(), ".claude", "skills", "lemmaflow");

  const existed = existsSync(target);
  mkdirSync(path.dirname(target), { recursive: true });
  cpSync(SKILL_DIR, target, { recursive: true });

  ok(`${existed ? "updated" : "installed"} the Claude skill at ${dim(target)}`);
  step(`Claude Code picks it up automatically — try: ${accent('"make this app production ready"')}`);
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
  if (!global) step(`commit ${bold(".claude/skills/lemmaflow/")} so your whole team's agents get it`);
}

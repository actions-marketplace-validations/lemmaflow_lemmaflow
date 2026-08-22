/**
 * Entry point. `lemmaflow <command>` dispatches; bare `lemmaflow` opens the
 * interactive engine — a menu over the same commands, so the first-run
 * experience is "type lemmaflow, see everything it can do".
 */
import { createRequire } from "node:module";
import { apiKey, authUrl, hasProjectLink, readConfig } from "./config.js";
import { CLI, accent, banner, bold, cmd, dim, gray, green, prompt, yellow } from "./ui.js";
import { login, logout, whoamiCommand } from "./commands/login.js";
import { pii, scan } from "./commands/scan.js";
import { ask, audit, findings, init, projects, push } from "./commands/cloud.js";
import { skill } from "./commands/skill.js";

const require = createRequire(import.meta.url);
const VERSION = require("../package.json").version;

const COMMANDS = {
  scan: { run: scan, tier: "free", help: "full local trust scan — pii, secrets, privacy, gdpr, retention" },
  pii: { run: pii, tier: "free", help: "PII exposure check only" },
  login: { run: login, tier: "free", help: "one-time API key setup (prints the auth URL)" },
  logout: { run: logout, tier: "free", help: "remove the saved key from this machine" },
  whoami: { run: whoamiCommand, tier: "free", help: "who the saved key belongs to" },
  init: { run: init, tier: "pro", help: "link this directory to a platform project" },
  push: { run: push, tier: "pro", help: "upload a code snapshot to the linked project" },
  audit: { run: audit, tier: "pro", help: "AI-native audit against the regulatory register (cited findings)" },
  findings: { run: findings, tier: "pro", help: "stored findings for the linked project" },
  projects: { run: projects, tier: "pro", help: "list your platform projects" },
  ask: { run: ask, tier: "pro", help: 'ask "…" — question the compliance agent about your project' },
  skill: { run: skill, tier: "free", help: "install the skill for Claude Code + AGENTS.md agents (--global for ~)" },
};

function helpText() {
  const lines = [banner(VERSION)];
  lines.push(`  ${bold("USAGE")}   ${CLI} [command] [options]`);
  lines.push("");
  lines.push(`  ${bold("FREE — runs locally, nothing leaves this machine")}`);
  for (const [name, c] of Object.entries(COMMANDS)) {
    if (c.tier === "free") lines.push(`    ${accent(name.padEnd(10))} ${dim(c.help)}`);
  }
  lines.push("");
  lines.push(`  ${bold("PRO — AI-native audit via your API key")} ${dim(`(free key: ${authUrl()})`)}`);
  for (const [name, c] of Object.entries(COMMANDS)) {
    if (c.tier === "pro") lines.push(`    ${accent(name.padEnd(10))} ${dim(c.help)}`);
  }
  lines.push("");
  lines.push(`  ${bold("OPTIONS")}`);
  lines.push(`    ${dim("--json            machine-readable output (scan/pii)")}`);
  lines.push(`    ${dim("--checks a,b      subset of: pii, secrets, privacy, gdpr, retention")}`);
  lines.push(`    ${dim("--report file.md  write a markdown report")}`);
  lines.push(`    ${dim("--fail-on sev     exit 2 when findings ≥ severity exist (CI)")}`);
  lines.push(`    ${dim("--key lfk_…       non-interactive login (agent panes, CI, piped shells)")}`);
  lines.push(`    ${dim("--exclude dir     keep a directory out of the audit/push snapshot")}`);
  lines.push(`    ${dim("                  (.lemmaflowignore in the repo root does the same, one per line)")}`);
  lines.push("");
  lines.push(`  ${bold("ENV")}`);
  lines.push(`    ${dim("LEMMAFLOW_API_KEY   use this key and skip login entirely")}`);
  lines.push(`    ${dim("LEMMAFLOW_API_BASE  point the CLI at another platform host")}`);
  lines.push("");
  lines.push(`  ${dim("docs: https://github.com/branecom/lemmaflow · platform: https://terminal.lemmaflow.io")}`);
  lines.push("");
  return lines.join("\n");
}

/** Bare `lemmaflow` — the engine activates. */
async function interactive() {
  process.stdout.write(banner(VERSION));

  const config = readConfig();
  const authed = Boolean(apiKey());
  const linked = hasProjectLink();
  process.stdout.write(
    `  ${authed ? green("●") : yellow("○")} ${authed ? `signed in${config?.login ? ` as ${bold(config.login)}` : ""}` : `not signed in ${dim("— free checks work anyway")}`}` +
      `${linked ? `   ${green("●")} project linked` : ""}\n\n`,
  );

  const items = [
    { key: "1", label: `${bold("scan")} — full trust scan ${gray("(free · local)")}`, run: () => scan([]) },
    { key: "2", label: `${bold("pii")} — PII exposure check ${gray("(free · local)")}`, run: () => pii([]) },
    {
      key: "3",
      label: `${bold("audit")} — AI-native audit, cited findings ${gray(authed ? "(pro)" : "(pro · sets up your key)")}`,
      run: () => audit(),
    },
    { key: "4", label: `${bold("ask")} — question the compliance agent ${gray("(pro)")}`, run: async () => ask([await prompt(`  your question: `)]) },
    { key: "5", label: `${bold("skill")} — install the skill in this project ${gray("(free)")}`, run: () => skill(["install"]) },
    { key: "6", label: authed ? `${bold("whoami")} / manage login` : `${bold("login")} — one-time key setup`, run: () => (authed ? whoamiCommand() : login([])) },
    { key: "h", label: dim("help — all commands and flags"), run: async () => process.stdout.write(helpText()) },
    { key: "q", label: dim("quit"), run: async () => {} },
  ];

  for (const item of items) process.stdout.write(`   ${accent(`[${item.key}]`)} ${item.label}\n`);
  process.stdout.write("\n");

  const choice = await prompt(`  ${accent(">")} `);
  const picked = items.find((i) => i.key === choice.toLowerCase());
  if (!picked || picked.key === "q") return;
  process.stdout.write("\n");
  await picked.run();
}

export async function main(argv) {
  const [command, ...rest] = argv;

  if (!command) {
    if (process.stdin.isTTY) return interactive();
    process.stdout.write(helpText());
    return;
  }
  if (command === "help" || command === "--help" || command === "-h") {
    process.stdout.write(helpText());
    return;
  }
  if (command === "version" || command === "--version" || command === "-v") {
    process.stdout.write(`${VERSION}\n`);
    return;
  }

  const entry = COMMANDS[command];
  if (!entry) {
    throw new Error(`unknown command "${command}" — run \`${cmd("help")}\``);
  }
  // A help flag must never fall through to the command itself: `audit --help`
  // once launched a real audit — and a multi-GB snapshot upload — because the
  // flag went unrecognized.
  if (rest.includes("--help") || rest.includes("-h")) {
    process.stdout.write(helpText());
    return;
  }
  await entry.run(rest);
}

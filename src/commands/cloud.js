/**
 * The API-connected commands — project lifecycle and the AI-native audit.
 * All of them require the one-time `lemmaflow login`; none of them run
 * without the user asking.
 */
import path from "node:path";
import { ask as apiAsk, createProject, listFindings, listProjects, runAudit, uploadSnapshot, whoami } from "../api.js";
import { apiKey, authUrl, readProjectLink, writeProjectLink } from "../config.js";
import { accent, bold, cmd, dim, fail, green, ok, prompt, red, step, yellow, SEVERITY_COLOR } from "../ui.js";
import { login } from "./login.js";

/** Every pro command funnels through this: no key → run the login flow inline. */
export async function ensureAuth() {
  if (apiKey()) return;
  step(`this command talks to the Lemmaflow platform — one-time setup first (${dim(authUrl())})`);
  await login([]);
  if (!apiKey()) throw new Error("no API key configured");
}

/** The linked project for this directory, creating one when asked to. */
async function ensureProject({ createIfMissing = true } = {}) {
  const link = readProjectLink();
  if (link?.projectId) return link;

  if (!createIfMissing) throw new Error(`this directory is not linked to a project — run \`${cmd("init")}\``);

  const defaultName = path.basename(process.cwd());
  const name = (await prompt(`  project name ${dim(`[${defaultName}]`)}: `)) || defaultName;
  step(`creating project "${name}"`);
  const project = await createProject(name);
  const file = writeProjectLink({ projectId: project.id, name });
  ok(`project #${project.id} created — linked via ${dim(file)} (no secret in it, safe to commit)`);
  return { projectId: project.id, name };
}

export async function init() {
  await ensureAuth();
  const existing = readProjectLink();
  if (existing?.projectId) {
    ok(`already linked to project #${existing.projectId}${existing.name ? ` (${existing.name})` : ""}`);
    return;
  }
  await ensureProject();
  step(`next: ${accent(cmd("audit"))} — uploads a snapshot and runs the AI audit`);
}

/** `--exclude a --exclude b` → ["a", "b"]. */
function excludeArgs(args = []) {
  const extra = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--exclude" && args[i + 1]) extra.push(args[++i]);
  }
  return extra;
}

export async function push(args = []) {
  await ensureAuth();
  const { projectId } = await ensureProject();
  const result = await uploadSnapshot(projectId, process.cwd(), step, excludeArgs(args));
  ok(`snapshot uploaded — ${result.fileCount} files, project is ${result.status}`);
}

export async function audit(args = []) {
  await ensureAuth();
  const { projectId } = await ensureProject();

  // Always audit what's on disk right now, not a stale snapshot.
  const uploaded = await uploadSnapshot(projectId, process.cwd(), step, excludeArgs(args));
  ok(`snapshot ready (${uploaded.fileCount} files)`);

  step("AI audit running — the agent reads your code against the regulatory register");
  const result = await runAudit(projectId, step);

  process.stdout.write("\n");
  const c = { critical: result.critical ?? 0, high: result.high ?? 0, medium: result.medium ?? 0 };
  ok(
    `audit complete — ${red(`${c.critical} critical`)} · ${red(`${c.high} high`)} · ${yellow(`${c.medium} medium`)} ${dim(
      `(${result.checks?.length ?? 0} checks, ${result.instrumentsScanned?.length ?? 0} instruments)`,
    )}`,
  );
  if (result.summary) process.stdout.write(`\n${result.summary}\n\n`);

  for (const f of result.findings ?? []) {
    const paint = SEVERITY_COLOR[f.severity] ?? ((s) => s);
    process.stdout.write(`  ${paint(f.severity.toUpperCase().padEnd(8))} ${f.title}\n`);
    process.stdout.write(`           ${dim(`${f.path} · ${f.rule}`)}\n`);
  }
  if ((result.findings ?? []).length > 0) process.stdout.write("\n");
  // "Clean" only means clean on what was assessed. A run covers a bounded,
  // risk-ranked slice of the applicable register, and a batch can come back
  // unassessed — saying nothing here once turned half-covered into "audit
  // complete" and a false all-clear.
  if ((result.instrumentsSkipped ?? 0) > 0) {
    process.stdout.write(
      `  ${yellow("!")} ${result.instrumentsSkipped} of ${result.totalCandidates ?? "?"} applicable instruments were not assessed in this run — run ${cmd("audit")} again to extend coverage\n`,
    );
  }
  step(`full detail, history and the dashboard: ${accent(authUrl().replace("/cli-auth", "/dashboard"))}`);
}

export async function findings() {
  await ensureAuth();
  const link = await ensureProject({ createIfMissing: false });
  const rows = await listFindings(link.projectId);
  if (rows.length === 0) {
    ok(`no stored findings — run \`${cmd("audit")}\` first`);
    return;
  }
  for (const f of rows) {
    const paint = SEVERITY_COLOR[f.severity] ?? ((s) => s);
    const state = f.state === "open" ? red("open") : f.state === "resolved" ? green("resolved") : dim("ignored");
    process.stdout.write(`  ${paint(f.severity.toUpperCase().padEnd(8))} [${state}] ${f.title}\n`);
    process.stdout.write(`           ${dim(`${f.displayPath ?? f.path}${f.line ? `:${f.line}` : ""} · ${f.instrumentName ?? f.rule}`)}\n`);
  }
}

export async function projects() {
  await ensureAuth();
  const rows = await listProjects();
  if (rows.length === 0) {
    step(`no projects yet — \`${cmd("init")}\` creates one from this directory`);
    return;
  }
  const here = readProjectLink()?.projectId;
  for (const p of rows) {
    const marker = p.id === here ? accent("→") : " ";
    const status = p.status === "ready" ? green(p.status) : p.status === "failed" ? red(p.status) : yellow(p.status);
    process.stdout.write(`  ${marker} #${String(p.id).padEnd(4)} ${bold(p.name.padEnd(28).slice(0, 28))} ${status} ${dim(p.source)}\n`);
  }
}

/**
 * The platform answers in typed blocks — `{kind:"text", body}` and
 * `{kind:"table", head, rows}`. The first printer here only knew a
 * `block.text` shape the server never sends, so every answer rendered as
 * silence; render what actually arrives, and keep the legacy shapes as
 * fallbacks rather than assumptions.
 */
export function renderAskBlocks(result) {
  const lines = [];
  for (const block of result?.blocks ?? []) {
    if (typeof block === "string") {
      lines.push(block, "");
    } else if (typeof block?.body === "string") {
      lines.push(block.body, "");
    } else if (typeof block?.text === "string") {
      lines.push(block.text, "");
    } else if (Array.isArray(block?.rows)) {
      const table = [...(Array.isArray(block.head) ? [block.head] : []), ...block.rows].map((r) =>
        (Array.isArray(r) ? r : [r]).map(String),
      );
      const widths = table.reduce(
        (w, row) => row.map((cell, i) => Math.max(w[i] ?? 0, cell.length)),
        [],
      );
      for (const row of table) {
        lines.push(`  ${row.map((cell, i) => cell.padEnd(widths[i])).join("  ")}`);
      }
      lines.push("");
    }
  }
  if (lines.length === 0 && result?.summary) lines.push(result.summary, "");
  if (Array.isArray(result?.followups) && result.followups.length > 0) {
    lines.push(...result.followups.map((f) => dim(`  ? ${f}`)), "");
  }
  return lines.join("\n");
}

export async function ask(args) {
  const query = args.filter((a) => !a.startsWith("--")).join(" ").trim();
  if (!query) throw new Error(`usage: ${cmd('ask "your question"')}`);
  await ensureAuth();
  const link = readProjectLink();

  const me = await whoami().catch(() => null);
  if (me) step(`asking as ${me.login}${link?.projectId ? ` · grounded in project #${link.projectId}` : ""}`);

  const result = await apiAsk(query, link?.projectId, step);
  process.stdout.write("\n");
  const rendered = renderAskBlocks(result);
  if (rendered.trim()) process.stdout.write(`${rendered}\n`);
  else fail("the platform returned an answer this CLI version could not render — update with: npm i -g lemmaflow");
}

export { fail };

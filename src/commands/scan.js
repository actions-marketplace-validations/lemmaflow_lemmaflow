/**
 * The free commands: `lemmaflow scan` and `lemmaflow pii`. Fully local.
 */
import path from "node:path";
import { runScan, shouldFail, SCANNERS } from "../engine.js";
import { renderJson, renderTerminal, writeMarkdownReport } from "../report.js";
import { ok, step } from "../ui.js";

function flagValue(args, flag) {
  const idx = args.indexOf(flag);
  return idx !== -1 ? args[idx + 1] : null;
}

export async function scan(args, { only } = {}) {
  const json = args.includes("--json");
  const target = args.find((a) => !a.startsWith("--") && a !== flagValue(args, "--checks") && a !== flagValue(args, "--report") && a !== flagValue(args, "--fail-on"));
  const root = path.resolve(target ?? ".");

  let checks = only ?? null;
  const checksFlag = flagValue(args, "--checks");
  if (!only && checksFlag) {
    checks = checksFlag.split(",").map((c) => c.trim()).filter(Boolean);
    const known = new Set(SCANNERS.map((s) => s.id));
    const unknown = checks.filter((c) => !known.has(c));
    if (unknown.length > 0) {
      throw new Error(`unknown checks: ${unknown.join(", ")} — available: ${[...known].join(", ")}`);
    }
  }

  const result = runScan(root, {
    checks: checks ?? undefined,
    onStep: json ? () => {} : step,
  });

  if (json) {
    process.stdout.write(`${renderJson(result)}\n`);
  } else {
    process.stdout.write(`${renderTerminal(result, { upsell: !only })}\n`);
  }

  const reportFile = flagValue(args, "--report");
  if (reportFile) {
    writeMarkdownReport(result, reportFile);
    if (!json) ok(`markdown report written to ${reportFile}`);
  }

  const failOn = flagValue(args, "--fail-on");
  if (failOn && shouldFail(result, failOn)) {
    process.exitCode = 2;
  }

  return result;
}

export async function pii(args) {
  return scan(args, { only: ["pii"] });
}

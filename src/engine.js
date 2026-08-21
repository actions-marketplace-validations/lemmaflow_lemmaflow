/**
 * The free scan engine. Fully local — no network, no account, no telemetry.
 * Reads the working tree, runs the built-in scanners, computes a trust score.
 *
 * The paid path (`lemmaflow audit`) is a different animal: an AI agent on the
 * platform that reads the code against a 211-instrument regulatory register.
 * This engine is deliberately honest about being pattern-based — the report
 * says what it checked and what it cannot see.
 */
import { collectFiles } from "./walker.js";
import { piiScanner } from "./scanners/pii.js";
import { secretsScanner } from "./scanners/secrets.js";
import { privacyScanner } from "./scanners/privacy.js";
import { gdprScanner } from "./scanners/gdpr.js";
import { retentionScanner } from "./scanners/retention.js";

export const SCANNERS = [piiScanner, secretsScanner, privacyScanner, gdprScanner, retentionScanner];

export const SEVERITY_ORDER = ["critical", "high", "medium", "low", "info"];

/** Trust score: start at 100, findings subtract with diminishing returns per check. */
const WEIGHT = { critical: 15, high: 8, medium: 3, low: 1, info: 0 };

export function trustScore(findings) {
  // Repeats of the same check decay 15 → 7.5 → 3.75… so one leaked key
  // pattern in 40 files reads as one systemic problem, not score zero.
  const seen = new Map();
  let penalty = 0;
  for (const f of findings) {
    const count = seen.get(f.check) ?? 0;
    penalty += (WEIGHT[f.severity] ?? 0) / 2 ** count;
    seen.set(f.check, count + 1);
  }
  return Math.max(0, Math.round(100 - penalty));
}

export function grade(score) {
  if (score >= 90) return { letter: "A", verdict: "production ready on the checks run" };
  if (score >= 75) return { letter: "B", verdict: "close — fix the highs before shipping" };
  if (score >= 55) return { letter: "C", verdict: "trust leakage — not production ready" };
  if (score >= 30) return { letter: "D", verdict: "serious trust leakage" };
  return { letter: "F", verdict: "do not ship this" };
}

/**
 * Runs the selected scanners over `root`.
 * @param {string} root directory to scan
 * @param {{checks?: string[], onStep?: (line: string) => void}} opts
 */
export function runScan(root, opts = {}) {
  const onStep = opts.onStep ?? (() => {});
  const started = Date.now();

  onStep(`reading ${root}`);
  const { files, truncated } = collectFiles(root);
  onStep(`${files.length} files collected${truncated ? " (limit hit — partial)" : ""}`);

  const wanted = opts.checks?.length
    ? SCANNERS.filter((s) => opts.checks.includes(s.id))
    : SCANNERS;

  const findings = [];
  for (const scanner of wanted) {
    onStep(`checking ${scanner.title.toLowerCase()}`);
    const result = scanner.run({ files, root });
    findings.push(...result);
  }

  findings.sort(
    (a, b) =>
      SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) ||
      a.file.localeCompare(b.file) ||
      a.line - b.line,
  );

  const counts = Object.fromEntries(SEVERITY_ORDER.map((s) => [s, 0]));
  for (const f of findings) counts[f.severity]++;

  const score = trustScore(findings);

  return {
    tool: "lemmaflow",
    mode: "free-local",
    root,
    scannedFiles: files.length,
    truncated,
    checks: wanted.map((s) => s.id),
    findings,
    counts,
    score,
    grade: grade(score),
    durationMs: Date.now() - started,
  };
}

/** True when `--fail-on <severity>` should make the process exit non-zero. */
export function shouldFail(result, failOn) {
  if (!failOn) return false;
  const threshold = SEVERITY_ORDER.indexOf(failOn);
  if (threshold === -1) return false;
  return result.findings.some((f) => SEVERITY_ORDER.indexOf(f.severity) <= threshold);
}

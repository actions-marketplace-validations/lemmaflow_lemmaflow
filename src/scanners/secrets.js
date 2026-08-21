/**
 * Secrets in source. A leaked credential is the fastest trust leak there is —
 * one `sk_live_` in a public repo is a breach, not a code smell.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { isTestLike } from "../walker.js";
import { SECRET_DETECTORS } from "./patterns.js";

function redact(value) {
  if (value.length <= 8) return "…";
  return `${value.slice(0, 6)}…${value.slice(-3)}`;
}

export const secretsScanner = {
  id: "secrets",
  title: "Leaked secrets",
  run({ files, root }) {
    const findings = [];

    for (const file of files) {
      const testLike = isTestLike(file.path);
      const isEnvFile = /(^|\/)\.env(\.|$)/.test(file.path) && !/\.env\.(example|sample|template)$/.test(file.path);

      for (let i = 0; i < file.lines.length; i++) {
        const line = file.lines[i];
        if (line.length > 2000) continue;

        for (const detector of SECRET_DETECTORS) {
          detector.regex.lastIndex = 0;
          let match;
          while ((match = detector.regex.exec(line)) !== null) {
            const value = detector.extract ? detector.extract(match) : match[0];
            if (detector.validate && !detector.validate(value, line)) continue;

            findings.push({
              check: `secrets.${detector.id}`,
              severity: testLike ? "medium" : "critical",
              title: `${detector.label} committed to the repo`,
              file: file.path,
              line: i + 1,
              snippet: redact(value),
              detail: `${detector.label} found in ${file.path}. Assume it is compromised: it is in every clone and in git history.`,
              fix: "Rotate the credential now, move it to an environment variable or secret store, then purge it from history.",
            });
            break; // one finding per detector per line is enough
          }
        }
      }

      // A real .env tracked in the repo is a finding on its own.
      if (isEnvFile) {
        findings.push({
          check: "secrets.env-file-tracked",
          severity: "high",
          title: ".env file inside the repository",
          file: file.path,
          line: 1,
          snippet: file.path,
          detail:
            "A dotenv file with real values is sitting where version control can see it. Even if it is gitignored *now*, it may already be in history.",
          fix: "Keep only .env.example in the repo; add .env to .gitignore and verify history is clean.",
        });
      }
    }

    // .env exists on disk but .gitignore doesn't cover it → one step from a leak.
    if (root && existsSync(path.join(root, ".env"))) {
      let gitignore = "";
      try {
        gitignore = readFileSync(path.join(root, ".gitignore"), "utf8");
      } catch {
        /* no .gitignore at all */
      }
      const covered = gitignore.split("\n").some((l) => /^\s*\*?\.?env(\.\*|\*)?\s*$/.test(l.trim()) || l.trim() === ".env");
      if (!covered) {
        findings.push({
          check: "secrets.env-not-ignored",
          severity: "high",
          title: ".env exists but is not gitignored",
          file: ".gitignore",
          line: 1,
          snippet: ".env",
          detail: "A local .env file exists and nothing in .gitignore excludes it — one `git add .` away from committing every secret in it.",
          fix: "Add `.env` (and `.env.*`) to .gitignore.",
        });
      }
    }

    return findings;
  },
};

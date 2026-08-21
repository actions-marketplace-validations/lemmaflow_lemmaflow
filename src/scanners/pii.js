/**
 * PII checker — the flagship free check. Finds personal data sitting in the
 * codebase itself: real emails, phone numbers, Aadhaar/PAN, card numbers,
 * SSNs in source, config, seeds and dumps. Checksum-validated where the
 * format allows it (Luhn for cards, Verhoeff for Aadhaar) so the report is
 * worth reading.
 */
import { isDocLike, isTestLike } from "../walker.js";
import { PII_DETECTORS } from "./patterns.js";

/** Cap per detector per file — a CSV of 10,000 emails is one finding, not 10,000. */
const MAX_PER_FILE = 3;

function redact(value) {
  if (value.length <= 6) return `${value[0]}…${value[value.length - 1]}`;
  return `${value.slice(0, 3)}…${value.slice(-2)}`;
}

export const piiScanner = {
  id: "pii",
  title: "PII exposure",
  run({ files }) {
    const findings = [];

    for (const file of files) {
      const docLike = isDocLike(file.path);
      const testLike = isTestLike(file.path);
      const perDetector = new Map();

      for (let i = 0; i < file.lines.length; i++) {
        const line = file.lines[i];
        if (line.length > 2000) continue; // minified/data line — not evidence

        for (const detector of PII_DETECTORS) {
          if (docLike && detector.id === "email") continue; // authors sign docs
          if ((perDetector.get(detector.id) ?? 0) >= MAX_PER_FILE) continue;

          detector.regex.lastIndex = 0;
          let match;
          while ((match = detector.regex.exec(line)) !== null) {
            const value = match[0];
            if (detector.validate && !detector.validate(value, line)) continue;

            const count = perDetector.get(detector.id) ?? 0;
            if (count >= MAX_PER_FILE) break;
            perDetector.set(detector.id, count + 1);

            const highStakes = ["aadhaar", "credit-card", "ssn", "pan"].includes(detector.id);
            findings.push({
              check: `pii.${detector.id}`,
              severity: testLike ? "low" : highStakes ? "critical" : "high",
              title: `${detector.label} in ${testLike ? "test data" : "source"}`,
              file: file.path,
              line: i + 1,
              snippet: redact(value),
              detail: testLike
                ? `${detector.label} (${redact(value)}) in test/fixture data. Even sample data trains habits — generate synthetic values instead.`
                : `${detector.label} (${redact(value)}) committed to the repository. Anyone with repo access — and every clone, fork and backup — has it.`,
              fix: testLike
                ? "Replace with clearly synthetic data (faker, invalid checksums)."
                : "Remove the value, rotate/notify as required, and purge it from git history (git filter-repo).",
            });
          }
        }
      }
    }

    return findings;
  },
};

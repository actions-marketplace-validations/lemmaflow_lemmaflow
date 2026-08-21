/**
 * Privacy hygiene — where personal data *flows*, not where it sits.
 * PII reaching logs, third-party trackers, insecure cookies, sensitive data
 * in browser storage, plaintext transport.
 */
import { isTestLike } from "../walker.js";

const LOG_CALL = /\b(console\.(log|info|warn|error|debug)|logger?\.\w+|log\.(info|warn|error|debug)|print(ln)?|puts|echo|fmt\.Print\w*|System\.out\.print\w*)\s*\(/;
const PII_IDENTIFIER = /\b(email|e_mail|phone|mobile|aadhaar|aadhar|pan[_-]?(no|num|number|card)|ssn|passport|password|passwd|dob|date[_-]?of[_-]?birth|address|card[_-]?(no|num|number)|cvv|otp|access[_-]?token|auth[_-]?token|session[_-]?id)\b/i;

const TRACKERS = [
  { pattern: /googletagmanager\.com|google-analytics\.com|\bgtag\s*\(|\bga\s*\(\s*['"]send/i, name: "Google Analytics / Tag Manager" },
  { pattern: /connect\.facebook\.net|\bfbq\s*\(/i, name: "Meta Pixel" },
  { pattern: /static\.hotjar\.com|\bhj\s*\(\s*['"]/, name: "Hotjar" },
  { pattern: /cdn\.mxpnl\.com|mixpanel\.(init|track)/i, name: "Mixpanel" },
  { pattern: /cdn\.segment\.com|analytics\.(load|track|identify)\s*\(/, name: "Segment" },
  { pattern: /clarity\.ms|\bclarity\s*\(\s*['"]/, name: "Microsoft Clarity" },
  { pattern: /cdn\.amplitude\.com|amplitude\.getInstance/i, name: "Amplitude" },
];

const SENSITIVE_STORAGE = /(localStorage|sessionStorage)\.setItem\s*\(\s*["'`][^"'`]*(token|password|secret|email|phone|aadhaar|pan|card|ssn|auth)[^"'`]*["'`]/i;

export const privacyScanner = {
  id: "privacy",
  title: "Privacy hygiene",
  run({ files }) {
    const findings = [];
    const trackersSeen = new Map(); // name -> first location

    for (const file of files) {
      const testLike = isTestLike(file.path);
      const isCode = /\.(js|jsx|ts|tsx|mjs|cjs|py|rb|go|java|kt|php|cs|rs|swift|scala|vue|svelte)$/.test(file.path);
      const isMarkup = /\.(html|htm|ejs|erb|hbs|njk|pug|jsx|tsx|vue|svelte)$/.test(file.path);
      let piiLogsInFile = 0;

      for (let i = 0; i < file.lines.length; i++) {
        const line = file.lines[i];
        if (line.length > 2000) continue;

        // PII flowing into logs.
        if (isCode && !testLike && piiLogsInFile < 5 && LOG_CALL.test(line) && PII_IDENTIFIER.test(line)) {
          piiLogsInFile++;
          const what = line.match(PII_IDENTIFIER)?.[0] ?? "personal data";
          findings.push({
            check: "privacy.pii-in-logs",
            severity: /password|token|otp|cvv|aadhaar|card/i.test(what) ? "critical" : "high",
            title: `\`${what}\` written to logs`,
            file: file.path,
            line: i + 1,
            snippet: line.trim().slice(0, 120),
            detail: `A log statement references \`${what}\`. Logs outlive databases — they get shipped to third parties, kept for years and read by people who never had access to production data.`,
            fix: "Log an opaque id instead, or redact the field before logging (structured-logging redaction hooks).",
          });
        }

        // Trackers — inventory once each across the repo.
        if ((isMarkup || isCode) && !testLike) {
          for (const tracker of TRACKERS) {
            if (!trackersSeen.has(tracker.name) && tracker.pattern.test(line)) {
              trackersSeen.set(tracker.name, { file: file.path, line: i + 1 });
            }
          }
        }

        // Cookies set without flags.
        if (isCode && !testLike && /(res\.cookie|setCookie|set_cookie|Set-Cookie)/i.test(line) && /session|auth|token|sid/i.test(line)) {
          const block = file.lines.slice(i, i + 5).join(" ");
          if (!/httpOnly|http_only/i.test(block)) {
            findings.push({
              check: "privacy.cookie-flags",
              severity: "medium",
              title: "Session cookie without HttpOnly",
              file: file.path,
              line: i + 1,
              snippet: line.trim().slice(0, 120),
              detail: "A session-ish cookie is set with no HttpOnly in sight, leaving it readable by any injected script.",
              fix: "Set httpOnly (and secure + sameSite) on every auth/session cookie.",
            });
          }
        }

        // Sensitive values in browser storage.
        if (isCode && !testLike && SENSITIVE_STORAGE.test(line)) {
          findings.push({
            check: "privacy.sensitive-web-storage",
            severity: "medium",
            title: "Sensitive value in localStorage/sessionStorage",
            file: file.path,
            line: i + 1,
            snippet: line.trim().slice(0, 120),
            detail: "Web storage is readable by every script on the origin and survives XSS. Tokens and personal data do not belong there.",
            fix: "Keep tokens in HttpOnly cookies or in memory; keep personal data server-side.",
          });
        }

        // Plaintext HTTP to a real host.
        if (isCode && !testLike && /(fetch|axios|request|urlopen|http\.get|HttpClient)\s*[(.]/.test(line)) {
          const url = line.match(/["'`](http:\/\/[^"'`\s]+)["'`]/);
          if (url && !/localhost|127\.0\.0\.1|0\.0\.0\.0|\.local|host\.docker\.internal|example\./.test(url[1])) {
            findings.push({
              check: "privacy.plaintext-http",
              severity: "medium",
              title: "API call over plaintext HTTP",
              file: file.path,
              line: i + 1,
              snippet: url[1].slice(0, 100),
              detail: `Request to ${url[1].split("/").slice(0, 3).join("/")} goes over unencrypted HTTP — anything personal in it is readable in transit.`,
              fix: "Use https:// (and HSTS on your own endpoints).",
            });
          }
        }
      }
    }

    // One inventory finding per tracker, not one per occurrence.
    for (const [name, where] of trackersSeen) {
      findings.push({
        check: "privacy.third-party-tracker",
        severity: "medium",
        title: `${name} present`,
        file: where.file,
        line: where.line,
        snippet: name,
        detail: `${name} ships user behaviour to a third party. That is a disclosure + consent obligation (GDPR consent before non-essential trackers fire; DPDP notice), not just a script tag.`,
        fix: "Gate the tracker behind consent, and name it in your privacy notice.",
      });
    }

    return findings;
  },
};

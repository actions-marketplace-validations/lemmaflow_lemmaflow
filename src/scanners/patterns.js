/**
 * Shared detectors. Every regex here is deliberately paired with a validator
 * or context filter — the difference between a PII scanner people keep in CI
 * and one they uninstall after the first hundred false positives.
 */

/* ------------------------------------------------------------------ */
/* Checksums                                                            */
/* ------------------------------------------------------------------ */

/** Luhn check — filters card-number lookalikes (timestamps, ids). */
export function luhnValid(digits) {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return false;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

/**
 * Verhoeff check — Aadhaar numbers carry a Verhoeff checksum digit, so a
 * random 12-digit number fails it 90% of the time. Standard tables.
 */
const V_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const V_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

export function verhoeffValid(digits) {
  let c = 0;
  const reversed = digits.split("").reverse();
  for (let i = 0; i < reversed.length; i++) {
    const d = reversed[i].charCodeAt(0) - 48;
    if (d < 0 || d > 9) return false;
    c = V_D[c][V_P[i % 8][d]];
  }
  return c === 0;
}

/* ------------------------------------------------------------------ */
/* PII detectors                                                        */
/* ------------------------------------------------------------------ */

/** Obvious placeholder/sample values that should never count as PII. */
const PLACEHOLDER = /example\.(com|org|net)|test\.com|localhost|acme|lorem|jane\.?doe|john\.?doe|user@|foo@|bar@|someone@|you@|noreply|no-reply|donotreply|@email\.com|@domain\.|xxx|0000000|1234567|placeholder|sample|dummy|fake/i;

export function isPlaceholder(value) {
  return PLACEHOLDER.test(value);
}

export const PII_DETECTORS = [
  {
    id: "email",
    label: "Email address",
    regex: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
    validate: (value) => !isPlaceholder(value),
  },
  {
    id: "in-phone",
    label: "Indian mobile number",
    // +91 optional, then a real mobile prefix (6-9) and nine more digits, not
    // embedded in a longer digit run.
    regex: /(?<![\d\w])(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?![\d\w])/g,
    validate: (value, line) =>
      /phone|mobile|contact|whatsapp|msisdn|tel|call|sms|otp|\+91/i.test(line) && !isPlaceholder(value),
  },
  {
    id: "aadhaar",
    label: "Aadhaar number",
    regex: /(?<![\d\w])[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}(?![\d\w])/g,
    validate: (value) => verhoeffValid(value.replace(/[\s-]/g, "")),
  },
  {
    id: "pan",
    label: "PAN (Indian tax id)",
    // Real PAN structure: 4th char is the holder-type letter.
    regex: /(?<![A-Z0-9])[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z](?![A-Z0-9])/g,
    validate: (value, line) => /pan|tax|kyc|gst/i.test(line) && !isPlaceholder(value),
  },
  {
    id: "ssn",
    label: "US Social Security number",
    regex: /(?<![\d\w-])(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\d\w-])/g,
    validate: (value, line) => /ssn|social.?security|tax/i.test(line),
  },
  {
    id: "credit-card",
    label: "Payment card number",
    regex: /(?<![\d\w])(?:4\d{3}|5[1-5]\d{2}|3[47]\d{2}|6(?:011|5\d{2}))[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{1,4}(?![\d\w])/g,
    validate: (value) => {
      const digits = value.replace(/[\s-]/g, "");
      return digits.length >= 13 && digits.length <= 19 && luhnValid(digits) && !/^(\d)\1+$/.test(digits);
    },
  },
];

/* ------------------------------------------------------------------ */
/* Secret detectors                                                     */
/* ------------------------------------------------------------------ */

/** Values that are clearly not live secrets. */
const SECRET_PLACEHOLDER =
  /^(x+|\*+|\.+|-+|<.*>|\$\{.*\}|\$[A-Z_]+|%[A-Z_]+%|\{\{.*\}\}|your[-_].*|change[-_ ]?me.*|replace[-_ ]?me.*|placeholder.*|example.*|sample.*|dummy.*|test.*|secret.*|password.*|to[-_ ]?do.*|tbd.*|n\/?a)$/i;

export function isSecretPlaceholder(value) {
  return SECRET_PLACEHOLDER.test(value) || /process\.env|os\.environ|getenv|import\.meta\.env|env\(/.test(value);
}

export const SECRET_DETECTORS = [
  { id: "aws-access-key", label: "AWS access key id", regex: /(?<![A-Z0-9])(AKIA|ASIA)[0-9A-Z]{16}(?![A-Z0-9])/g },
  { id: "github-token", label: "GitHub token", regex: /(?<![\w])(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,}/g },
  { id: "google-api-key", label: "Google API key", regex: /(?<![\w])AIza[0-9A-Za-z_-]{35}(?![\w-])/g },
  { id: "stripe-live-key", label: "Stripe live secret key", regex: /(?<![\w])(sk|rk)_live_[0-9a-zA-Z]{16,}/g },
  { id: "slack-token", label: "Slack token", regex: /(?<![\w])xox[baprs]-[0-9A-Za-z-]{10,}/g },
  { id: "openai-key", label: "OpenAI API key", regex: /(?<![\w])sk-(proj-)?[A-Za-z0-9_-]{32,}(?![\w-])/g },
  { id: "anthropic-key", label: "Anthropic API key", regex: /(?<![\w])sk-ant-[A-Za-z0-9_-]{24,}/g },
  { id: "private-key-block", label: "Private key material", regex: /-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY( BLOCK)?-----/g },
  {
    id: "jwt",
    label: "Hardcoded JWT",
    regex: /(?<![\w.-])eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?![\w-])/g,
  },
  {
    id: "connection-string",
    label: "Credentialed connection string",
    regex: /(postgres(ql)?|mysql|mongodb(\+srv)?|redis|amqp):\/\/[^\s'"]*:[^\s'":@]{4,}@[^\s'"]+/gi,
    validate: (value) =>
      !/localhost|127\.0\.0\.1|0\.0\.0\.0|host\.docker\.internal|\$\{|\$[A-Z_]|%s|<|example/i.test(value) &&
      !/:\/\/[^:]+:(password|pass|changeme|postgres|root|admin|secret|test)@/i.test(value),
  },
  {
    id: "generic-assignment",
    label: "Hardcoded credential assignment",
    regex: /(?<![\w])(api[_-]?key|api[_-]?secret|auth[_-]?token|access[_-]?token|client[_-]?secret|secret[_-]?key|private[_-]?key|passwd|password)\s*[:=]\s*["'`]([^"'`\s]{8,})["'`]/gi,
    extract: (match) => match[2],
    validate: (value) => !isSecretPlaceholder(value) && /[0-9]/.test(value) && /[a-zA-Z]/.test(value),
  },
];

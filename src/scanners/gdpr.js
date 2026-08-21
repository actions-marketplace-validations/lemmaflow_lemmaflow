/**
 * GDPR basics. A static scanner cannot certify GDPR compliance — nothing can
 * without reading your contracts — but it *can* catch the structural gaps
 * every DPA letter starts with: collecting personal data with no privacy
 * notice anywhere, no deletion path, consent defaulted to yes.
 */

const COLLECTS_PII =
  /type=["']email["']|input[^>]*name=["'](email|phone|name|address)|\b(email|phone|first_name|last_name|full_name)\b.*\b(required|validate|serializer|schema|z\.string|yup\.)/i;

const PRIVACY_ARTIFACT = /privacy[-_ ]?(policy|notice)|\/privacy|PRIVACY\.md|datenschutz/i;
const DELETION_PATH = /delete[-_ ]?(account|user|my[-_ ]?data)|right[-_ ]?to[-_ ]?(be[-_ ]?forgotten|erasure)|data[-_ ]?deletion|erase[-_ ]?(user|account|data)|gdpr[-_ ]?delete|forget[-_ ]?me/i;
const EXPORT_PATH = /data[-_ ]?(export|portability|download)|export[-_ ]?(my[-_ ]?)?data|takeout/i;
const CONSENT_SIGNAL = /consent|opt[-_ ]?in|agree[-_ ]?to[-_ ]?terms|acceptedTerms|cookie[-_ ]?banner|cmp\b/i;

/** Data processors worth naming in a privacy notice. */
const PROCESSORS = [
  { pattern: /stripe/i, name: "Stripe" },
  { pattern: /razorpay/i, name: "Razorpay" },
  { pattern: /sendgrid|@sendgrid/i, name: "SendGrid" },
  { pattern: /mailchimp|mandrill/i, name: "Mailchimp" },
  { pattern: /twilio/i, name: "Twilio" },
  { pattern: /sentry/i, name: "Sentry" },
  { pattern: /firebase|firestore/i, name: "Firebase" },
  { pattern: /supabase/i, name: "Supabase" },
  { pattern: /intercom/i, name: "Intercom" },
  { pattern: /hubspot/i, name: "HubSpot" },
  { pattern: /openai|anthropic/i, name: "an LLM provider (OpenAI/Anthropic)" },
];

export const gdprScanner = {
  id: "gdpr",
  title: "GDPR basics",
  run({ files }) {
    const findings = [];

    let collectsAt = null;
    let hasPrivacyArtifact = false;
    let hasDeletionPath = false;
    let hasExportPath = false;
    let hasConsentSignal = false;
    const processors = new Map();

    for (const file of files) {
      if (!collectsAt && COLLECTS_PII.test(file.text)) {
        const idx = file.lines.findIndex((l) => COLLECTS_PII.test(l));
        collectsAt = { file: file.path, line: idx + 1 };
      }
      if (PRIVACY_ARTIFACT.test(file.path) || PRIVACY_ARTIFACT.test(file.text)) hasPrivacyArtifact = true;
      if (DELETION_PATH.test(file.text)) hasDeletionPath = true;
      if (EXPORT_PATH.test(file.text)) hasExportPath = true;
      if (CONSENT_SIGNAL.test(file.text)) hasConsentSignal = true;

      // Pre-checked consent boxes are an explicit GDPR violation (Planet49).
      for (let i = 0; i < file.lines.length; i++) {
        const line = file.lines[i];
        if (line.length > 2000) continue;
        if (/(consent|marketing|newsletter|subscribe)/i.test(line) && /(checked(=\{?true\}?|="checked"|\s|>)|defaultChecked)/.test(line) && /input|checkbox/i.test(line)) {
          findings.push({
            check: "gdpr.pre-checked-consent",
            severity: "high",
            title: "Pre-checked consent checkbox",
            file: file.path,
            line: i + 1,
            snippet: line.trim().slice(0, 120),
            detail: "Consent must be an affirmative act — a pre-ticked box is not consent under GDPR (CJEU Planet49) and not valid consent under India's DPDP Act either.",
            fix: "Default the checkbox to unchecked and record the affirmative action.",
          });
        }
      }

      if (/package\.json$|requirements.*\.txt$|Gemfile$|go\.mod$|pom\.xml$|build\.gradle/.test(file.path) || /\.(js|ts|py|rb|go|java|php)$/.test(file.path)) {
        for (const p of PROCESSORS) {
          if (!processors.has(p.name) && p.pattern.test(file.text)) {
            processors.set(p.name, file.path);
          }
        }
      }
    }

    // The structural findings only fire when the repo actually collects PII —
    // a CLI tool with no users has no GDPR surface.
    if (collectsAt) {
      if (!hasPrivacyArtifact) {
        findings.push({
          check: "gdpr.no-privacy-notice",
          severity: "high",
          title: "Collects personal data, no privacy notice found",
          file: collectsAt.file,
          line: collectsAt.line,
          snippet: "personal data collected here",
          detail: "The code collects personal data (email/phone/name inputs) but nothing in the repo references a privacy policy or notice. Transparency is the first obligation in GDPR (Art. 13) and DPDP (s.5 notice).",
          fix: "Publish a privacy notice and link it wherever data is collected.",
        });
      }
      if (!hasDeletionPath) {
        findings.push({
          check: "gdpr.no-deletion-path",
          severity: "high",
          title: "No account/data deletion path found",
          file: collectsAt.file,
          line: collectsAt.line,
          snippet: "no deletion route/handler detected",
          detail: "Personal data is collected but no code path suggests users can delete their account or data. Erasure (GDPR Art. 17, DPDP s.12) needs a real implementation, not a support inbox.",
          fix: "Ship a delete-account endpoint that actually erases or anonymises the user's rows.",
        });
      }
      if (!hasExportPath) {
        findings.push({
          check: "gdpr.no-export-path",
          severity: "medium",
          title: "No data-export path found",
          file: collectsAt.file,
          line: collectsAt.line,
          snippet: "no export route/handler detected",
          detail: "No sign of a data-portability path (GDPR Art. 20). Users should be able to get their data out in a machine-readable format.",
          fix: "Add an export-my-data endpoint (JSON is fine).",
        });
      }
      if (!hasConsentSignal) {
        findings.push({
          check: "gdpr.no-consent-signal",
          severity: "medium",
          title: "No consent capture detected",
          file: collectsAt.file,
          line: collectsAt.line,
          snippet: "no consent/opt-in code detected",
          detail: "Nothing in the repo looks like consent capture (opt-in, terms acceptance, cookie banner). If any processing relies on consent, it has to be captured and provable.",
          fix: "Record an affirmative consent event (who, when, to which text version).",
        });
      }
    }

    if (processors.size > 0) {
      const names = [...processors.keys()].join(", ");
      findings.push({
        check: "gdpr.processor-inventory",
        severity: "info",
        title: `${processors.size} third-party data processor${processors.size > 1 ? "s" : ""} detected`,
        file: processors.values().next().value,
        line: 1,
        snippet: names,
        detail: `Detected integrations that likely process personal data: ${names}. Each needs a DPA and a line in your privacy notice; transfers outside your users' region may need safeguards.`,
        fix: "Keep a processor register: name, purpose, data shared, DPA status.",
      });
    }

    return findings;
  },
};

/**
 * Data retention. The quietest trust leak: data collected forever, deleted
 * never. A static pass can see the shape of it — personal-data columns with
 * no lifecycle anywhere, database dumps committed to the repo, soft-delete
 * columns that keep everything.
 */

const PII_COLUMN = /\b(email|phone|mobile|address|full_?name|first_?name|last_?name|dob|date_of_birth|aadhaar|pan_number|ssn|passport)\b/i;
const SCHEMA_FILE = /\.(sql|prisma)$|schema\.(rb|py|ts|js)$|(^|\/)migrations?\//i;
const MODEL_FILE = /models?\/|entities\/|\.entity\.(ts|js)$|models?\.py$/i;
const RETENTION_SIGNAL = /retention|ttl\b|time[-_ ]?to[-_ ]?live|expireAfterSeconds|expires?_at|lifecycle[-_ ]?(rule|policy)|purge|archiv|anonymi[sz]|cron.*(delete|clean)|delete.*older|INTERVAL.*DELETE/i;

export const retentionScanner = {
  id: "retention",
  title: "Data retention",
  run({ files }) {
    const findings = [];

    let piiSchemaAt = null;
    let hasRetentionSignal = false;
    let hasSoftDelete = false;

    for (const file of files) {
      const isSchemaish = SCHEMA_FILE.test(file.path) || MODEL_FILE.test(file.path);

      if (isSchemaish && PII_COLUMN.test(file.text)) {
        if (!piiSchemaAt) {
          const idx = file.lines.findIndex((l) => PII_COLUMN.test(l));
          piiSchemaAt = { file: file.path, line: idx + 1 };
        }
        if (/deleted_at|is_deleted|soft.?delete/i.test(file.text)) hasSoftDelete = true;
      }
      if (RETENTION_SIGNAL.test(file.text)) hasRetentionSignal = true;

      // Database dumps and exports do not belong in version control.
      if (/\.(dump|sql\.gz|bak)$|(^|\/)(dumps?|backups?)\/.*\.(sql|csv|json)$/i.test(file.path) || (/\.sql$/i.test(file.path) && /INSERT INTO/i.test(file.text) && PII_COLUMN.test(file.text))) {
        findings.push({
          check: "retention.dump-in-repo",
          severity: "critical",
          title: "Database dump with personal data in the repo",
          file: file.path,
          line: 1,
          snippet: file.path,
          detail: "A data dump containing personal-data columns is committed. Every clone of this repo is now an uncontrolled copy of user data with no retention, no access control, no audit trail.",
          fix: "Delete it, purge it from git history, and move backups to storage with lifecycle rules.",
        });
      }

      // Log files committed to the repo.
      if (/\.log$/i.test(file.path) && file.text.length > 500) {
        findings.push({
          check: "retention.logs-in-repo",
          severity: "medium",
          title: "Log file committed to the repo",
          file: file.path,
          line: 1,
          snippet: file.path,
          detail: "Runtime logs are in version control — they accumulate personal data over time and version control never forgets.",
          fix: "Gitignore *.log; ship logs to a store with a retention window instead.",
        });
      }
    }

    if (piiSchemaAt && !hasRetentionSignal) {
      findings.push({
        check: "retention.no-lifecycle",
        severity: "high",
        title: "Personal data stored with no retention lifecycle",
        file: piiSchemaAt.file,
        line: piiSchemaAt.line,
        snippet: "PII columns, no TTL/purge/retention code found",
        detail: "The schema stores personal data and nothing in the repo mentions retention, TTL, purging or anonymisation. Storage limitation (GDPR Art. 5(1)(e); DPDP s.8(7) requires erasure once the purpose is served) means 'keep forever' needs a justification you don't appear to have written down.",
        fix: "Define a retention period per data category and implement the purge job that enforces it.",
      });
    }

    if (piiSchemaAt && hasSoftDelete && !hasRetentionSignal) {
      findings.push({
        check: "retention.soft-delete-forever",
        severity: "medium",
        title: "Soft delete with no hard-delete follow-up",
        file: piiSchemaAt.file,
        line: piiSchemaAt.line,
        snippet: "deleted_at present, no purge job found",
        detail: "Rows are soft-deleted (`deleted_at`) but nothing appears to hard-delete them later. To the user their data is gone; on your disk it is retained indefinitely — the worst of both.",
        fix: "Schedule a purge that hard-deletes (or anonymises) soft-deleted rows after your retention window.",
      });
    }

    return findings;
  },
};

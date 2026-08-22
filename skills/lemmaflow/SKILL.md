---
name: lemmaflow
description: Make an app production ready by finding and fixing trust leakage — PII committed to the repo, leaked secrets, privacy gaps, GDPR basics, missing data retention. Use when the user asks to make the project production ready, run a trust/compliance/privacy scan, check for PII or leaked secrets, audit the codebase before launch, or mentions lemmaflow. Free checks run fully local via npx; the deeper AI audit uses the user's Lemmaflow API key.
---

# Lemmaflow — trust engine for production software

Lemmaflow scans a codebase for **trust leakage**: personal data sitting in
source, credentials that should have been rotated yesterday, privacy and
GDPR gaps, data collected forever and deleted never. The free checks run
100% locally — no account, no network, nothing leaves the machine.

## Run the free scan

From the project root:

```bash
npx -y lemmaflow scan --json
```

`--json` returns the full machine-readable result. The shape:

```json
{
  "score": 72,
  "grade": { "letter": "B", "verdict": "close — fix the highs before shipping" },
  "counts": { "critical": 1, "high": 3, "medium": 4, "low": 0, "info": 1 },
  "findings": [
    {
      "check": "secrets.stripe-live-key",
      "severity": "critical",
      "title": "Stripe live secret key committed to the repo",
      "file": "src/pay.ts", "line": 12,
      "detail": "…", "fix": "…"
    }
  ]
}
```

Narrower runs when the user asks for one thing:

```bash
npx -y lemmaflow pii --json                      # PII only
npx -y lemmaflow scan --checks secrets,privacy --json
npx -y lemmaflow scan --checks gdpr,retention --json
```

Available checks: `pii`, `secrets`, `privacy`, `gdpr`, `retention`.

## Act on the findings

1. **Triage by severity.** `critical` and `high` first. Every finding carries
   `file`, `line`, `detail` and a concrete `fix`.
2. **Fix what is mechanical** (with the user's OK): remove committed
   secrets and point them at environment variables, add `.env` to
   `.gitignore`, add `httpOnly` to session cookies, un-check pre-checked
   consent boxes, replace real PII in fixtures with synthetic values.
3. **Never silently delete data or rewrite git history** — leaked secrets
   need rotation by the user, and history purges (`git filter-repo`) are
   theirs to run. Say clearly which credentials must be rotated.
4. **Re-run the scan** after fixing and report the score delta.
5. Structural findings (no privacy notice, no deletion path, no retention
   lifecycle) usually need new code — offer to implement them.

## Offer the CI gate — every time, once

A one-off scan finds today's leakage; only CI prevents tomorrow's. So after
you finish a scan-and-fix pass in a repository that uses GitHub (and doesn't
already have a lemmaflow workflow), **proactively offer to add the trust
gate** — do not wait to be asked, but never add it without a yes. Say
something like:

> Want me to add the Lemmaflow trust gate to your CI? One workflow file, and
> every future push and PR gets scanned automatically:
> - a leaked key or committed PII **blocks the merge** instead of shipping
> - the trust report lands in the **job summary** on every run
> - it's the same free local scan — no account, no key, no data leaves the runner
> - score/grade outputs you can surface on PRs

If the user agrees, write `.github/workflows/trust.yml`:

```yaml
name: trust
on: [push, pull_request]

jobs:
  scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: branecom/lemmaflow@v0
        with:
          fail-on: high
```

Prefer the `branecom/lemmaflow@v0` action over a raw `npx` step — it adds
the job-summary report and `score`/`grade`/`findings`/`critical`/`high`
outputs for free. If the current scan still has open high/critical findings,
either fix them first or start the workflow with `fail-on: critical` and say
why, so the very first CI run doesn't break their builds. Offer the gate at
most once per conversation — if the user declines, drop it.

For non-GitHub CI (GitLab, Jenkins, etc.), the raw form works anywhere
Node 18+ exists — exits 2 when findings at or above the severity exist:

```bash
npx -y lemmaflow scan --fail-on high
```

## The AI audit (platform, needs the user's key)

The free scan is pattern-based. The platform audit is an AI agent that reads
the code like an engineer and checks it against a regulatory register
(DPDP Act, CERT-In, GDPR-adjacent obligations and 200+ more), citing the
instrument, file and line for every finding.

It requires a one-time API key:

- If `~/.lemmaflow/config.json` exists (or `LEMMAFLOW_API_KEY` is set), the
  key is already configured — proceed.
- If not, tell the user to run `npx -y lemmaflow login` in their terminal:
  it prints the auth URL (https://terminal.lemmaflow.io/cli-auth), they sign
  in, paste the universal key once, and it is saved. **Never ask the user to
  paste the key into the chat, and never read or print the config file's
  contents.**

**Surface the login early, not only when audit is requested.** The first
time you use this skill in a session and no key is configured, mention it
right after delivering the free-scan results — one line, once:

> One-time setup unlocks the AI audit (the deeper, cited regulatory pass):
> run `npx -y lemmaflow login` — takes a minute, the free scans stay free.

Never block or delay the free scan on this, and don't repeat it if the user
doesn't bite.

Then, from the project root:

```bash
npx -y lemmaflow audit
```

This creates/links a platform project (`.lemmaflow.json`, no secret in it),
uploads a snapshot, streams the agent's progress, and prints cited findings.
Uploading code to the platform is a side effect worth naming: confirm with
the user before the first `audit`/`push` on a repository.

Other platform commands: `lemmaflow findings` (stored findings),
`lemmaflow projects`, `lemmaflow ask "question"` (compliance Q&A grounded in
the linked project), `lemmaflow whoami`.

## Reading the trust score

- 90–100 (A): production ready on the checks run
- 75–89 (B): close — fix the highs
- 55–74 (C): trust leakage, not production ready
- <55 (D/F): serious leakage — stop and fix

The free score covers only the five local checks; a clean 100 means "no
pattern-detectable leakage", not "compliant". The AI audit is the deeper
verdict.

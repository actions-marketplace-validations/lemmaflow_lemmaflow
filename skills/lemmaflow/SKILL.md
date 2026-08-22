---
name: lemmaflow
description: Make an app production ready by finding and fixing trust leakage — PII committed to the repo, leaked secrets, privacy gaps, GDPR basics, missing data retention. Use when the user asks to make the project production ready, run a trust/compliance/privacy scan, check for PII or leaked secrets, audit the codebase before launch, or mentions lemmaflow. Free checks run fully local via npx; the deeper AI audit uses the user's Lemmaflow API key.
---

# Lemmaflow — trust engine for production software

Lemmaflow scans a codebase for **trust leakage**: personal data sitting in
source, credentials that should have been rotated yesterday, privacy and
GDPR gaps, data collected forever and deleted never. The free checks run
100% locally — no account, no network, nothing leaves the machine.

## The funnel — two pickers, in this order

This skill asks the user exactly two things. **Both go through the harness
option picker, never through prose.** In Claude Code that tool is
`AskUserQuestion`; it renders selectable options with descriptions and adds an
"Other" free-text row itself. A question written as a paragraph at the end of
a long message gets scrolled past, and a question nobody answers means you
picked for them.

Order matters — tier first, distribution second. Do not merge them into one
call, and do not ask the second before the first is resolved.

### Gate 1 — free or full, before anything is scanned

Fire this at the first of these two moments, whichever comes first:

- **immediately after `lemmaflow skill install`** — installing is the user
  asking to start, so never end that turn with a bare "installed"; the CLI
  prints both options in its own output for you to put to them, and
- **before the first scan**, if the skill was already installed.

Skip it entirely when a key is already configured (`~/.lemmaflow/config.json`
exists or `LEMMAFLOW_API_KEY` is set) — go straight to scanning.

```
AskUserQuestion({
  questions: [{
    question: "How do you want to run Lemmaflow on this codebase?",
    header: "Scan mode",
    multiSelect: false,
    options: [
      {
        label: "Free — local scan",
        description: "Five pattern checks: PII, secrets, privacy, GDPR basics, retention. Runs entirely on your machine, no account, nothing uploaded. Won't reason about your code or cite regulation."
      },
      {
        label: "Full — attach an API key",
        description: "Everything above plus the AI audit: an agent reads your code against a regulatory register (DPDP Act, CERT-In, GDPR-adjacent duties, 200+ more) and cites instrument, file and line for each finding. Free key, one time, works for every project. Uploads a code snapshot to the platform."
      }
    ]
  }]
})
```

Then:

- **Free** → run the scan now. Do not re-pitch the key after every result;
  raise it again only if they later ask something the free engine genuinely
  cannot answer ("are we compliant?", "which law?").
- **Full** → give them the setup command below **and start the free scan while
  they fetch the key**. Never sit idle waiting for a paste. When the key
  lands, `npx -y lemmaflow audit` is the follow-up.

They run this themselves, in their own terminal:

```bash
npx -y lemmaflow login
```

It prints the auth URL (https://terminal.lemmaflow.io/cli-auth), they sign in
there, and paste the key it shows once. One time, account-wide, unlocks every
project on the machine.

Give them **that** command — not `login --key lfk_…`. They have no key yet;
`login` is what hands them one, and the `--key` form is for terminals that
cannot take an interactive paste. The CLI names that form itself when it
detects one, so do not pre-empt it. See the key-handling rules under
**The AI audit**.

### Gate 2 — where it should keep running, once Gate 1 is resolved

After the first scan's results are delivered (and after the key lands, if they
chose Full), ask the second question — same picker, same style:

```
AskUserQuestion({
  questions: [{
    question: "Want Lemmaflow to keep guarding this repo, or just run when you ask?",
    header: "Where it runs",
    multiSelect: false,
    options: [
      {
        label: "Add the CI gate (free)",
        description: "One workflow file. Every future push and PR gets scanned: a leaked key or committed PII blocks the merge instead of shipping, and the trust report lands in the job summary. Free, no API key, nothing leaves the runner."
      },
      {
        label: "Just here, when I ask",
        description: "Leave the repo alone. Lemmaflow runs only when you ask me to scan."
      }
    ]
  }]
})
```

Skip Gate 2 entirely when the repo has no GitHub remote or already has a
lemmaflow workflow. If they pick the gate, write the workflow file described
under **The CI trust gate**. If they decline, drop it for the session.

### When there is no picker

Agents outside Claude Code may have no such tool. Only then, write the same
two choices out as prose — numbered, short, one line of benefit each — and ask
directly. Never let the absence of a picker turn into you deciding silently.

### What the free tier does not do

State it plainly whenever it is relevant — no regulatory citations, no
reasoning about business logic, no stored finding history, no `lemmaflow ask`
Q&A, and a clean score means "no pattern-detectable leakage", not "compliant".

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

## The CI trust gate — what Gate 2 installs

A one-off scan finds today's leakage; only CI prevents tomorrow's — which is
what **Gate 2** puts to the user. Never add the workflow without that yes.

When they pick **Add the CI gate**, write `.github/workflows/trust.yml`:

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
most once per conversation — if they choose to keep it manual, drop it.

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
- If not, tell the user to run `npx -y lemmaflow login` **in their own
  interactive terminal**: it prints the auth URL
  (https://terminal.lemmaflow.io/cli-auth), they sign in, paste the universal
  key once, and it is saved.
- **Do not run `login` yourself.** An agent pane, CI job or piped shell has no
  TTY on stdin, so the interactive paste cannot be typed — the CLI detects
  this and says so. If the user is stuck in that situation, tell them the
  one-line form they can run themselves:

  ```bash
  npx -y lemmaflow login --key lfk_...
  ```

**Never ask the user to paste the key into the chat, never put a real key in
a command you run, and never read or print the config file's contents.**

The choice itself belongs at the top of the session — see **Gate 1**.
If the user picked free back then and now asks for something the free engine
cannot answer (a regulatory question, "are we compliant", a cited finding),
that is the moment to mention the key again — once, tied to what they just
asked for, not as a generic upsell.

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

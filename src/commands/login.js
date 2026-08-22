/**
 * `lemmaflow login` — the one-time key setup.
 *
 * Flow: print the auth URL → the user signs in there → the platform mints a
 * universal account key and shows it once → the user pastes it here → we
 * validate it against /api/cli/whoami and save it to ~/.lemmaflow/config.json.
 * Every later command reads the file; nobody types the key twice.
 *
 * Terminals without a TTY on stdin (agent panes, CI, piped shells) cannot
 * carry the paste at all — they take `--key lfk_…` or LEMMAFLOW_API_KEY.
 */
import { apiBase, authUrl, clearConfig, configPath, readConfig, writeConfig } from "../config.js";
import { whoami } from "../api.js";
import { accent, bold, canPrompt, cmd, dim, fail, ok, prompt, step } from "../ui.js";

const KEY_PREFIX = "lfk_";
const MAX_ATTEMPTS = 3;

/**
 * A paste arrives dirtier than it looks: bracketed-paste escapes from the
 * terminal, quotes from a shell, a `Bearer ` prefix from someone copying an
 * Authorization header. Strip all of it before judging the key.
 */
export function normalizeKey(raw) {
  let key = String(raw ?? "").replace(/\x1b\[20[01]~/g, "").trim();
  key = key.replace(/^["'`]+|["'`]+$/g, "");
  key = key.replace(/^Bearer\s+/i, "");
  return key.trim();
}

export function looksLikeKey(key) {
  return key.startsWith(KEY_PREFIX) && key.length > KEY_PREFIX.length + 8;
}

function authInstructions() {
  return [
    "",
    `  ${bold("Connect your terminal to Lemmaflow — one time only.")}`,
    "",
    `  1. Open   ${accent(authUrl())}`,
    `  2. Sign in ${dim("(GitHub — sign-up and sign-in are the same button)")}`,
    `  3. Copy the ${bold("universal API key")} it shows you`,
    `     ${dim("account-wide, works for every project — treat it like a password")}`,
    "",
  ].join("\n");
}

/** Interactive paste, with room to fumble it. */
async function askForKey() {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const key = normalizeKey(await prompt(`  paste your API key: `, { secret: true }));
    if (looksLikeKey(key)) return key;
    if (attempt === MAX_ATTEMPTS) break;
    fail(
      key
        ? `that doesn't look like a Lemmaflow key — they start with ${bold(KEY_PREFIX)}`
        : `nothing came through — paste with ${bold("Ctrl+Shift+V")} (or right-click) and press Enter`,
    );
  }
  throw new Error(`no key after ${MAX_ATTEMPTS} tries — you can also run \`${cmd(`login --key ${KEY_PREFIX}…`)}\``);
}

export async function login(args) {
  const existing = readConfig();
  if (existing?.apiKey && !args.includes("--force")) {
    const user = await whoami(existing.apiKey).catch(() => null);
    if (user) {
      ok(`already signed in as ${bold(user.login)} — key on file at ${dim(configPath())}`);
      step(`use ${accent(cmd("login --force"))} to replace the key`);
      return;
    }
    fail("the saved key no longer works — let's replace it");
  }

  // --key (and LEMMAFLOW_API_KEY) are the non-interactive paths: CI, agents,
  // any terminal that cannot carry a keystroke.
  const flagIndex = args.indexOf("--key");
  let key = normalizeKey(flagIndex !== -1 ? args[flagIndex + 1] : process.env.LEMMAFLOW_API_KEY);

  if (!key) {
    process.stdout.write(authInstructions());

    if (!canPrompt()) {
      // No TTY on stdin: readline would resolve empty immediately and the
      // failure would read as "your key was rejected", which it wasn't.
      throw new Error(
        [
          "this terminal can't take an interactive paste (stdin is not a TTY — agent panes, CI and piped shells all land here)",
          `  one-liner instead:  ${accent(cmd(`login --key ${KEY_PREFIX}…`))}`,
          `  or set ${bold("LEMMAFLOW_API_KEY")} in the environment and skip login entirely`,
        ].join("\n"),
      );
    }

    key = await askForKey();
  }

  if (!looksLikeKey(key)) {
    throw new Error(`that doesn't look like a Lemmaflow key (they start with ${KEY_PREFIX}) — copy it from ${authUrl()}`);
  }

  step("validating the key");
  const user = await whoami(key);

  const file = writeConfig({ apiKey: key, apiBase: apiBase(existing), login: user.login, savedAt: new Date().toISOString() });
  ok(`signed in as ${bold(user.login)}`);
  ok(`key saved to ${dim(file)} — you will not be asked again`);
}

export async function logout() {
  if (clearConfig()) ok("signed out — key removed from this machine (revoke it on the auth page too if it may have leaked)");
  else step("nothing to remove — no key was saved");
}

export async function whoamiCommand() {
  const config = readConfig();
  if (!config?.apiKey && !process.env.LEMMAFLOW_API_KEY) {
    step(`not signed in — free checks work anyway; ${accent(cmd("login"))} unlocks the AI audit`);
    return;
  }
  const user = await whoami();
  ok(`${bold(user.login)} ${dim(`· ${apiBase()}`)}`);
}

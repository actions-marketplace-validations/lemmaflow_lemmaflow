/**
 * `lemmaflow login` — the one-time key setup.
 *
 * Flow: print the auth URL → the user signs in there → the platform mints a
 * universal account key and shows it once → the user pastes it here → we
 * validate it against /api/cli/whoami and save it to ~/.lemmaflow/config.json.
 * Every later command reads the file; nobody types the key twice.
 */
import { apiBase, authUrl, clearConfig, configPath, readConfig, writeConfig } from "../config.js";
import { whoami } from "../api.js";
import { accent, bold, dim, fail, ok, prompt, step } from "../ui.js";

export async function login(args) {
  const existing = readConfig();
  if (existing?.apiKey && !args.includes("--force")) {
    const user = await whoami(existing.apiKey).catch(() => null);
    if (user) {
      ok(`already signed in as ${bold(user.login)} — key on file at ${dim(configPath())}`);
      step(`use ${accent("lemmaflow login --force")} to replace the key`);
      return;
    }
    fail("the saved key no longer works — let's replace it");
  }

  // --key for non-interactive use (CI, agents).
  const flagIndex = args.indexOf("--key");
  let key = flagIndex !== -1 ? args[flagIndex + 1] : null;

  if (!key) {
    process.stdout.write(
      [
        "",
        `  ${bold("Connect your terminal to Lemmaflow — one time only.")}`,
        "",
        `  1. Open   ${accent(authUrl())}`,
        `  2. Sign in ${dim("(GitHub — sign-up and sign-in are the same button)")}`,
        `  3. Copy the ${bold("universal API key")} it shows you`,
        `     ${dim("account-wide, works for every project — treat it like a password")}`,
        "",
      ].join("\n"),
    );
    key = await prompt(`  paste your API key: `, { secret: true });
  }

  if (!key || !key.startsWith("lfk_")) {
    throw new Error("that doesn't look like a Lemmaflow key (they start with lfk_) — copy it from the auth page");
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
    step(`not signed in — free checks work anyway; ${accent("lemmaflow login")} unlocks the AI audit`);
    return;
  }
  const user = await whoami();
  ok(`${bold(user.login)} ${dim(`· ${apiBase()}`)}`);
}

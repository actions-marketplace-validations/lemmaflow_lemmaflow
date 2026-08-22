/**
 * Terminal UI primitives. Zero dependencies on purpose — a trust tool that
 * pulls forty transitive packages onto your machine before it audits your
 * code has already lost the argument. ANSI codes and readline are enough.
 */
import readline from "node:readline";

const TTY = process.stdout.isTTY && !process.env.NO_COLOR;

const wrap = (open, close) => (s) => (TTY ? `\x1b[${open}m${s}\x1b[${close}m` : String(s));

export const bold = wrap(1, 22);
export const dim = wrap(2, 22);
export const red = wrap(31, 39);
export const green = wrap(32, 39);
export const yellow = wrap(33, 39);
export const cyan = wrap(36, 39);
export const gray = wrap(90, 39);
/** Brand orange (256-color 202), falls back to yellow on 16-color terminals. */
export const accent = TTY ? (s) => `\x1b[38;5;202m${s}\x1b[39m` : (s) => String(s);

export const SEVERITY_COLOR = {
  critical: (s) => bold(red(s)),
  high: red,
  medium: yellow,
  low: cyan,
  info: gray,
};

export function banner(version) {
  const mark = accent("▚▞");
  return [
    "",
    `  ${mark} ${bold("LEMMAFLOW")} ${dim(`v${version}`)}`,
    `  ${dim("trust engine for production software")}`,
    "",
  ].join("\n");
}

export function heading(text) {
  return `\n${accent("//")} ${bold(text.toUpperCase())}\n`;
}

export function hr() {
  return dim("─".repeat(Math.min(72, process.stdout.columns || 72)));
}

/** `- label` progress line, matching the platform's step aesthetic. */
export function step(text) {
  process.stdout.write(`${dim("-")} ${text}\n`);
}

export function ok(text) {
  process.stdout.write(`${green("+")} ${text}\n`);
}

export function warn(text) {
  process.stdout.write(`${yellow("!")} ${text}\n`);
}

export function fail(text) {
  process.stdout.write(`${red("x")} ${text}\n`);
}

/**
 * True when there is a human at a keyboard on the other end of stdin.
 *
 * Agent terminals, CI runners and piped shells hand the child a stdin that is
 * not a TTY: `rl.question` either gets an immediate empty line or never gets
 * one at all. Callers that need typed input must check this first and offer a
 * flag instead — asking anyway reads back as "your input was rejected".
 */
export function canPrompt() {
  return Boolean(process.stdin.isTTY);
}

/** Terminals wrap pasted text in bracketed-paste escapes; readline keeps them. */
const BRACKETED_PASTE = /\x1b\[20[01]~/g;

/** Ask one question, resolve with the trimmed answer ("" if stdin ends first). */
export function prompt(question, { secret = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    let done = false;
    let cleanup = () => {};

    const finish = (answer) => {
      if (done) return;
      done = true;
      cleanup();
      rl.close();
      resolve(String(answer ?? "").replace(BRACKETED_PASTE, "").trim());
    };

    // stdin ended without a line — resolve empty rather than hang forever.
    rl.on("close", () => finish(""));

    if (secret && process.stdin.isTTY) {
      // Mask the echo: readline writes the prompt, we swallow the keystrokes.
      const onData = () => {
        // Redraw the prompt line so typed characters never persist on screen.
        readline.cursorTo(process.stdout, question.length);
        readline.clearLine(process.stdout, 1);
      };
      process.stdin.on("data", onData);
      cleanup = () => {
        process.stdin.off("data", onData);
        process.stdout.write("\n");
      };
      rl.question(question, finish);
    } else {
      rl.question(question, finish);
    }
  });
}

/** y/N confirm. */
export async function confirm(question) {
  const answer = await prompt(`${question} ${dim("[y/N]")} `);
  return /^y(es)?$/i.test(answer);
}

/* ------------------------------------------------------------------ */
/* How to type a lemmaflow command back at the shell                    */
/* ------------------------------------------------------------------ */

/**
 * Practically nobody installs this globally — the README, the skill and every
 * doc say `npx -y lemmaflow`. Printing a bare `lemmaflow login` therefore
 * hands the user a command their shell does not have, which is exactly the
 * dead end they hit. Echo back the prefix that actually got us here.
 */
const VIA_NPX = /[\/]_npx[\/]/.test(process.argv[1] ?? "") || process.env.npm_command === "exec";

/** `npx -y lemmaflow` or `lemmaflow`, whichever the user can actually run. */
export const CLI = VIA_NPX ? "npx -y lemmaflow" : "lemmaflow";

/** Build a copy-pasteable command: cmd("login --force") → "npx -y lemmaflow login --force". */
export const cmd = (rest) => (rest ? `${CLI} ${rest}` : CLI);

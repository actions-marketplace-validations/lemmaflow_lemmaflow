#!/usr/bin/env node
import { main } from "../src/cli.js";

main(process.argv.slice(2)).catch((err) => {
  // One line, red, no stack — the stack is for `--debug`.
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`\x1b[31mx ${message}\x1b[0m\n`);
  if (process.argv.includes("--debug") && err instanceof Error && err.stack) {
    process.stderr.write(`${err.stack}\n`);
  }
  process.exit(1);
});

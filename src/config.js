/**
 * Two config files, two lifetimes:
 *
 * - `~/.lemmaflow/config.json` — the account. Holds the universal API key
 *   (an `lfk_` account-level credential) and the API base. Written once by
 *   `lemmaflow login`, chmod 600, never inside a repository — so it can
 *   never be committed by accident.
 *
 * - `./.lemmaflow.json` — the project. Holds the platform project id this
 *   directory is linked to. No secret in it, safe to commit.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export const DEFAULT_API_BASE = "https://terminal.lemmaflow.io";
export const AUTH_URL_PATH = "/cli-auth";

const CONFIG_DIR = path.join(homedir(), ".lemmaflow");
const CONFIG_PATH = path.join(CONFIG_DIR, "config.json");
const PROJECT_FILE = ".lemmaflow.json";

export function apiBase(config = readConfig()) {
  return (process.env.LEMMAFLOW_API_BASE || config?.apiBase || DEFAULT_API_BASE).replace(/\/+$/, "");
}

export function authUrl(config = readConfig()) {
  return `${apiBase(config)}${AUTH_URL_PATH}`;
}

export function readConfig() {
  try {
    return JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
  } catch {
    return null;
  }
}

export function writeConfig(config) {
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`);
  try {
    chmodSync(CONFIG_PATH, 0o600); // best-effort on Windows, meaningful elsewhere
  } catch {
    /* Windows ACLs don't map — the file is still under the user's profile */
  }
  return CONFIG_PATH;
}

export function clearConfig() {
  try {
    unlinkSync(CONFIG_PATH);
    return true;
  } catch {
    return false;
  }
}

/** The saved API key, or null. Env var wins so CI never needs a file. */
export function apiKey() {
  return process.env.LEMMAFLOW_API_KEY || readConfig()?.apiKey || null;
}

export function configPath() {
  return CONFIG_PATH;
}

/* ------------------------------------------------------------------ */
/* Project link (./.lemmaflow.json)                                     */
/* ------------------------------------------------------------------ */

export function readProjectLink(dir = process.cwd()) {
  try {
    return JSON.parse(readFileSync(path.join(dir, PROJECT_FILE), "utf8"));
  } catch {
    return null;
  }
}

export function writeProjectLink(link, dir = process.cwd()) {
  const file = path.join(dir, PROJECT_FILE);
  writeFileSync(file, `${JSON.stringify(link, null, 2)}\n`);
  return file;
}

export function hasProjectLink(dir = process.cwd()) {
  return existsSync(path.join(dir, PROJECT_FILE));
}

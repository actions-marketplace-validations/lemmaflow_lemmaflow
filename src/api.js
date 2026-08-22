/**
 * Platform client — everything behind the API key. The free scan never
 * touches this file; nothing here runs without an explicit pro command.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { apiBase, apiKey } from "./config.js";
import { cmd } from "./ui.js";

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function request(pathname, { method = "GET", body, headers = {}, raw = false } = {}) {
  const key = apiKey();
  if (!key) throw new ApiError(`no API key configured — run \`${cmd("login")}\` first`, 401);

  const res = await fetch(`${apiBase()}${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(body && !raw ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: raw ? body : body ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    throw new ApiError(detail?.error ?? `${method} ${pathname} failed (${res.status})`, res.status);
  }
  return res;
}

export async function whoami(key) {
  // Validation path takes an explicit key (login hasn't saved it yet).
  const res = await fetch(`${apiBase()}/api/cli/whoami`, {
    headers: { Authorization: `Bearer ${key ?? apiKey()}` },
  });
  if (!res.ok) throw new ApiError("that key was not accepted — generate a fresh one on the auth page", res.status);
  return res.json();
}

export async function listProjects() {
  return (await request("/api/projects")).json();
}

export async function createProject(name) {
  const res = await request("/api/projects", { method: "POST", body: { name, source: "cli" } });
  return res.json();
}

export async function listFindings(projectId) {
  return (await request(`/api/findings?projectId=${projectId}`)).json();
}

/**
 * What a snapshot never carries. Mirrors the free scan's walker (a 7.5GB
 * vendor/ tree once rode along because the two lists had drifted), plus the
 * files whose whole point is to hold secrets — a trust scanner uploading a
 * `.env` to its own platform would be the leak it exists to catch.
 */
const SNAPSHOT_EXCLUDES = [
  "node_modules", "vendor", "dist", "build", "out",
  ".next", ".nuxt", ".svelte-kit",
  ".venv", "venv", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache",
  "target", ".gradle", ".idea", ".vscode", ".cache", "coverage",
  ".terraform", ".serverless", ".turbo",
  ".env", ".env.*", "*.pem",
];

/**
 * Everything git ignores, so the snapshot honors the repo's own definition
 * of "not source" — the funnel promises that gitignored files never leave
 * the machine, and this is what makes that promise true. `git ls-files`
 * applies real gitignore semantics (nested files, negations); when git or
 * the .git directory is missing, fall back to the root .gitignore's plain
 * patterns.
 */
function gitIgnoredExcludes(root) {
  const git = spawnSync(
    "git",
    ["-C", root, "-c", "core.quotepath=off", "ls-files", "--others", "--ignored", "--exclude-standard", "--directory"],
    { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 },
  );
  if (!git.error && git.status === 0) {
    return git.stdout
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((p) => {
        // Paths with special characters come back C-quoted; unwrap or skip.
        if (p.startsWith('"')) {
          try {
            return JSON.parse(p);
          } catch {
            return "";
          }
        }
        return p;
      })
      .filter(Boolean)
      .map((p) => p.replace(/\/+$/, ""));
  }
  try {
    return readFileSync(path.join(root, ".gitignore"), "utf8")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#") && !l.startsWith("!"))
      .map((l) => l.replace(/^\/+|\/+$/g, ""));
  } catch {
    return [];
  }
}

/**
 * The exclude set for one snapshot: the defaults, everything git ignores,
 * anything from the repo's `.lemmaflowignore` (one pattern per line, `#`
 * comments), and any `--exclude` values from the command line.
 */
export function snapshotExcludes(root, extra = []) {
  const patterns = [...SNAPSHOT_EXCLUDES, ...gitIgnoredExcludes(root), ...extra];
  try {
    for (const line of readFileSync(path.join(root, ".lemmaflowignore"), "utf8").split("\n")) {
      const p = line.trim();
      if (p && !p.startsWith("#")) patterns.push(p.replace(/\/+$/, ""));
    }
  } catch {
    /* no ignore file — the defaults stand */
  }
  return patterns;
}

const SNAPSHOT_LIMIT = 100 * 1024 * 1024;
const OVERSIZE_HINT =
  "List the large directories in a .lemmaflowignore file (one per line) or pass --exclude <dir>, then rerun.";

/**
 * Packs the working tree with the system tar (present on macOS, Linux, WSL
 * and Git Bash — the same requirement the platform's own connect script has)
 * and uploads it as the project snapshot.
 *
 * The tarball streams to stdout instead of a temp file: GNU tar parses a
 * `C:\...` argument to -f as a remote host:path, so a temp-file path broke
 * every Git Bash user on Windows (bsdtar in PowerShell was fine, which is
 * why it slipped through). Both tars write `-f -` identically.
 */
export async function uploadSnapshot(projectId, root, onStep = () => {}, extraExcludes = []) {
  onStep(`packing ${root}`);
  const tar = spawnSync(
    "tar",
    ["-czf", "-", "--exclude-vcs", ...snapshotExcludes(root, extraExcludes).map((p) => `--exclude=${p}`), "."],
    // Relative input path for the same drive-letter reason; cwd anchors it.
    { cwd: root, stdio: "pipe", maxBuffer: SNAPSHOT_LIMIT + 1024 * 1024 },
  );
  if (tar.error?.code === "ENOBUFS") {
    throw new Error(`snapshot exceeds the 100MB limit. ${OVERSIZE_HINT}`);
  }
  if (tar.error || tar.status !== 0) {
    throw new Error(
      `tar failed: ${tar.error?.message || tar.stderr?.toString().trim() || "is tar installed? (macOS/Linux/WSL/Git Bash)"}`,
    );
  }

  const body = tar.stdout;
  if (body.length > SNAPSHOT_LIMIT) {
    throw new Error(`snapshot is ${Math.round(body.length / 1048576)}MB — the limit is 100MB. ${OVERSIZE_HINT}`);
  }
  onStep(`uploading ${Math.ceil(body.length / 1024)}KB`);
  const res = await request(`/api/projects/${projectId}/snapshot`, {
    method: "POST",
    raw: true,
    body,
    headers: { "Content-Type": "application/gzip" },
  });
  return res.json();
}

/**
 * Consumes a newline-delimited JSON stream (`{type:"step"|"result"|"error"}`
 * frames — the same protocol the web console uses) and resolves with the
 * result frame.
 */
async function consumeNdjson(res, onStep) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let idx;
    while ((idx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      if (!line.trim()) continue;
      const frame = JSON.parse(line);
      if (frame.type === "step") onStep(frame.text);
      else if (frame.type === "error") throw new ApiError(frame.message, 500);
      else if (frame.type === "result") return frame;
    }
  }
  throw new ApiError("stream ended without a result", 500);
}

/** The AI-native audit: the platform's agent reads the snapshot against the
 *  regulatory register and streams its steps as it works. */
export async function runAudit(projectId, onStep = () => {}) {
  const res = await request("/api/scans", { method: "POST", body: { projectId } });
  return consumeNdjson(res, onStep);
}

/** Ask the compliance agent a question, optionally grounded in a project. */
export async function ask(query, projectId, onStep = () => {}) {
  const res = await request("/api/ask", { method: "POST", body: { query, projectId } });
  return consumeNdjson(res, onStep);
}

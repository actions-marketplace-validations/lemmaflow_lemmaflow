/**
 * Collects the text files a scan should read. Bounded on purpose: the free
 * scan runs on laptops and in CI, so it must finish in seconds on any honest
 * repository and refuse to drown in a vendored one.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/** Directories that are never the user's own source. */
const SKIP_DIRS = new Set([
  ".git",
  ".hg",
  ".svn",
  "node_modules",
  "vendor",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".venv",
  "venv",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  "target",
  ".gradle",
  ".idea",
  ".vscode",
  ".cache",
  "coverage",
  ".terraform",
  ".serverless",
  ".turbo",
]);

/** Extensions that are binary or useless to scan. */
const SKIP_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".svg", ".avif", ".bmp",
  ".woff", ".woff2", ".ttf", ".otf", ".eot",
  ".mp3", ".mp4", ".webm", ".mov", ".avi", ".wav", ".ogg", ".flac",
  ".zip", ".gz", ".tar", ".tgz", ".bz2", ".xz", ".7z", ".rar", ".jar",
  ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
  ".exe", ".dll", ".so", ".dylib", ".bin", ".wasm", ".class", ".pyc",
  ".min.js", ".min.css", ".map",
  ".lock", ".lockb",
]);

/** Lockfiles and generated manifests by name. */
const SKIP_FILES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "composer.lock",
  "Cargo.lock",
  "poetry.lock",
  "uv.lock",
  "Gemfile.lock",
  "go.sum",
]);

export const LIMITS = {
  maxFileBytes: 1_000_000, // skip anything over ~1MB — minified or data, not source
  maxFiles: 5_000,
  maxTotalBytes: 80_000_000,
};

function isSkippableName(name) {
  if (SKIP_FILES.has(name)) return true;
  const lower = name.toLowerCase();
  for (const ext of SKIP_EXTENSIONS) {
    if (lower.endsWith(ext)) return true;
  }
  return false;
}

/** NUL byte in the first 8KB → binary, regardless of extension. */
function looksBinary(buffer) {
  const probe = buffer.subarray(0, 8192);
  return probe.includes(0);
}

/**
 * Walks `root` and returns `{ files, truncated }` where each file is
 * `{ path (relative, POSIX separators), text, lines }`. `truncated` is true
 * when a limit stopped the walk early — reports must say so rather than
 * pretend they covered everything.
 */
export function collectFiles(root) {
  const files = [];
  let totalBytes = 0;
  let truncated = false;

  const queue = ["."];
  while (queue.length > 0) {
    const rel = queue.shift();
    const abs = path.join(root, rel);

    let entries;
    try {
      entries = readdirSync(abs, { withFileTypes: true });
    } catch {
      continue;
    }

    // Deterministic order → deterministic reports.
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const entryRel = rel === "." ? entry.name : `${rel}${path.sep}${entry.name}`;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) queue.push(entryRel);
        continue;
      }
      if (!entry.isFile() || isSkippableName(entry.name)) continue;

      if (files.length >= LIMITS.maxFiles || totalBytes >= LIMITS.maxTotalBytes) {
        truncated = true;
        return { files, truncated };
      }

      let stat;
      try {
        stat = statSync(path.join(root, entryRel));
      } catch {
        continue;
      }
      if (stat.size > LIMITS.maxFileBytes) continue;

      let buffer;
      try {
        buffer = readFileSync(path.join(root, entryRel));
      } catch {
        continue;
      }
      if (looksBinary(buffer)) continue;

      totalBytes += buffer.length;
      const text = buffer.toString("utf8");
      files.push({
        path: entryRel.split(path.sep).join("/"),
        text,
        lines: text.split("\n"),
      });
    }
  }

  return { files, truncated };
}

/** Paths whose findings are demoted — sample data, not production exposure. */
export function isTestLike(filePath) {
  return /(^|\/)(tests?|__tests__|__mocks__|spec|specs|fixtures?|testdata|examples?|samples?|demo|mocks?|e2e|cypress|\.storybook|stories)(\/|$)|\.(test|spec|stories)\.[^./]+$|(^|\/)(seed|seeds|factories)\./i.test(
    filePath,
  );
}

/** Documentation-ish files where an email or phone number is usually intended. */
export function isDocLike(filePath) {
  return /\.(md|mdx|rst|txt|adoc)$|(^|\/)(LICENSE|NOTICE|AUTHORS|CODEOWNERS|CHANGELOG)([._-]|$)/i.test(filePath);
}

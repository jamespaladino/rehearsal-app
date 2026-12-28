#!/usr/bin/env node
// npm run check: every check for the app, in plain Node with nothing to install.
// A passing check prints one line; a failing one prints its output.

import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

// Add a test suite here to run it in the checks, on pull requests and before each deploy.
const SUITES = ["script-import/tests/run.js", "speech-lab/muffled-bench/score.test.mjs"]

const SYNTAX_DIRS = ["js", "script-import", "speech-lab/js", "scripts"]

const node = (...args) => {
  const { status, stdout, stderr, error } = spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 20 * 1024 * 1024 })
  return { ok: status === 0, out: `${stdout ?? ""}${stderr ?? ""}${error ? error.message : ""}`.trim() }
}

const scripts = SYNTAX_DIRS.flatMap((dir) =>
  fs
    .readdirSync(path.join(ROOT, dir), { recursive: true })
    .filter((file) => /\.m?js$/.test(file) && !file.split(path.sep).includes("node_modules"))
    .map((file) => path.join(dir, file)),
)

const syntaxErrors = scripts.map((file) => node("--check", file)).filter((r) => !r.ok)
const results = [
  { name: `syntax (${scripts.length} files)`, ok: !syntaxErrors.length, out: syntaxErrors.map((r) => r.out).join("\n\n") },
  ...SUITES.map((suite) => ({ name: suite, ...node(suite) })),
]

for (const { name, ok, out } of results) {
  if (ok) console.log(`✓ ${name}${name.startsWith("syntax") ? "" : `: ${out.split("\n").at(-1)}`}`)
  else console.log(`✗ ${name}\n${out}\n`)
}
process.exit(results.every((r) => r.ok) ? 0 : 1)

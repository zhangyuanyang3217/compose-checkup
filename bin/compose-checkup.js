#!/usr/bin/env node
// compose-checkup — read-only health check for Docker Compose files.
// Never modifies your files, never talks to Docker, no network.

import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { analyze, summarize } from "../src/check.js";
import { renderText, renderJson } from "../src/report.js";
import { messages, pickLang, format } from "../src/i18n.js";

const VERSION = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;
const COMPOSE_NAMES = ["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"];

function parseArgs(argv) {
  const opts = { target: ".", json: false, lang: null, envFile: null, fsCheck: true, strict: false, color: true, fixSuggestions: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--json": opts.json = true; break;
      case "--lang": opts.lang = argv[++i]; break;
      case "--env-file": opts.envFile = argv[++i]; break;
      case "--no-fs-check": opts.fsCheck = false; break;
      case "--strict": opts.strict = true; break;
      case "--fix-suggestions": opts.fixSuggestions = true; break;
      case "--no-color": opts.color = false; break;
      case "-h": case "--help": opts.help = true; break;
      case "-v": case "--version": opts.version = true; break;
      default:
        if (arg.startsWith("-")) {
          console.error(`Unknown option: ${arg}`);
          process.exit(2);
        }
        opts.target = arg;
    }
  }
  if (opts.lang && opts.lang !== "en" && opts.lang !== "zh") {
    console.error(`--lang must be "en" or "zh", got "${opts.lang}"`);
    process.exit(2);
  }
  return opts;
}

function resolveComposeFile(target) {
  const abs = path.resolve(target);
  if (existsSync(abs) && statSync(abs).isFile()) return abs;
  for (const name of COMPOSE_NAMES) {
    const candidate = path.join(abs, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

const opts = parseArgs(process.argv.slice(2));
const lang = pickLang(opts.lang);
const t = messages[lang];

if (opts.help) {
  console.log(t.usage);
  process.exit(0);
}
if (opts.version) {
  console.log(VERSION);
  process.exit(0);
}

const composeFile = resolveComposeFile(opts.target);
if (!composeFile) {
  console.error(format(t.fileNotFound, { dir: path.resolve(opts.target) }));
  process.exit(2);
}

const baseDir = path.dirname(composeFile);
const envPath = opts.envFile ? path.resolve(opts.envFile) : path.join(baseDir, ".env");
const envText = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";

const result = analyze({
  composeText: readFileSync(composeFile, "utf8"),
  envText,
  baseDir,
  fsCheck: opts.fsCheck,
  composePath: composeFile,
  readFile: (p) => (existsSync(p) ? readFileSync(p, "utf8") : null),
});

const displayFile = path.relative(process.cwd(), composeFile) || composeFile;
if (opts.json) {
  console.log(renderJson({ file: displayFile, ...result }, lang));
} else {
  const color = opts.color && process.stdout.isTTY && !process.env.NO_COLOR;
  console.log(renderText({ file: displayFile, ...result }, lang, { color, fixSuggestions: opts.fixSuggestions }));
}

const { errors, warnings } = summarize(result.findings);
process.exit(errors > 0 || (opts.strict && warnings > 0) ? 1 : 0);

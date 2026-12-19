# 🩺 compose-checkup

[![npm version](https://img.shields.io/npm/v/compose-checkup.svg)](https://www.npmjs.com/package/compose-checkup)
[![CI](https://github.com/zhangyuanyang3217/compose-checkup/actions/workflows/ci.yml/badge.svg)](https://github.com/zhangyuanyang3217/compose-checkup/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**A friendly health check for your Docker Compose file.** It reads your
`compose.yaml` + `.env` and tells you — in plain language, with a fix for
every problem — what's going to break before you run `docker compose up`.

[中文说明](README.zh-CN.md)

Built for homelab / NAS / self-hosted setups, where the classic failures are
not security-audit findings but *"why won't it start"* and *"where did my
data go"*.

- **Read-only.** Never modifies your files, never talks to Docker, no network.
- **Bilingual.** English and Chinese reports (`--lang zh`), auto-detected.
- **CI-friendly.** `--json` output and meaningful exit codes.
- **Zero config.** One command, no config file required.
- **Copy-paste fixes.** `--fix-suggestions` appends ready-to-paste YAML/shell snippets (still read-only).

## Quick start

```bash
# in the folder with your compose.yaml
npx compose-checkup

# or point it somewhere
npx compose-checkup ~/homelab/immich
npx compose-checkup docker-compose.yml --lang zh
```

Requires Node.js 18+. `include:` and `extends:` are resolved before checking, so inherited services are checked too.

## What it looks like

```text
🩺 compose-checkup — Docker Compose health check
Checking examples/bad/compose.yaml

✖ ERROR  Variable ${DB_PASSWORD} is used in the Compose file but is not defined in .env and has no default — it will silently become an empty string.
   Fix: Add DB_PASSWORD to your .env, or give it a default like ${DB_PASSWORD:-fallback}.

✖ ERROR  Host port 8080/tcp is published by both "web" and "api" — the second one will fail to start with "port is already allocated".
   Fix: Change one of them, e.g. "8081:3000" instead of "8080:3000".

✖ ERROR  Service "web" mounts "./missing-data", which does not exist on this machine. Docker will silently create it as an empty folder owned by root — your app then starts with no data and may fail on permissions.
   Fix: Create the folder first (mkdir -p ./missing-data), or fix the path if it's a typo / leftover from another machine.

⚠ WARN   Service "api" mounts "/data" as an anonymous volume. Its data lives in a random-named Docker volume that's easy to lose track of and hard to back up.
   Fix: Give it a name: add a top-level "volumes:" entry and mount "name:/data", or bind-mount a folder you control.

5 error(s), 12 warning(s), 1 tip(s) across 4 service(s)
```

Try it on the bundled examples: `npx compose-checkup examples/bad` and
`npx compose-checkup examples/good`.

## What it checks

| Severity | Checks |
| --- | --- |
| ✖ Error | YAML syntax errors (with line/column), host-port conflicts (including port ranges), bind-mount paths that don't exist, missing `env_file`, `${VAR}` used but not defined in `.env`, required `${VAR:?...}` missing/empty, `depends_on` a service that doesn't exist, `condition: service_healthy` on a service with no working healthcheck, duplicate `container_name`, service with no `image:`/`build:`, missing/cyclic `include:` and `extends:` targets, undeclared secrets/configs/networks, secret/config files that don't exist, local `build:` contexts that don't exist |
| ⚠ Warning | `latest` or untagged images, no restart policy (won't survive a reboot), anonymous volumes, empty `.env` values, pass-through env vars that aren't defined, `privileged: true`, Docker socket mounts, mounting `/`, `SYS_ADMIN`/`ALL` capabilities, `network_mode: host`, healthcheck with no `test`, invalid healthcheck durations, healthcheck `timeout` not shorter than `interval` |
| ℹ Tip | No healthcheck on a service others depend on, named volumes not declared at top level, data bind mounts you should make sure are in your backups, services that only run under a profile |

## Options

```text
Usage: compose-checkup [path] [options]

  path              Compose file, or a directory containing one (default: current directory)

Options:
  --json            Machine-readable JSON output (for CI)
  --lang <en|zh>    Report language (default: system language)
  --env-file <path> .env file to read (default: .env next to the Compose file)
  --no-fs-check     Skip checking whether bind-mount paths exist on this machine
                    (useful in CI, where your NAS paths don't exist)
  --strict          Exit non-zero on warnings too, not just errors
  --fix-suggestions Append copy-paste fix snippets for findings that have one
  --no-color        Disable colored output
  -h, --help        Show this help
  -v, --version     Show version
```

Exit codes: `0` no errors · `1` errors found (or warnings with `--strict`) ·
`2` could not run.

### In CI (GitHub Actions)

```yaml
- uses: actions/setup-node@v4
  with:
    node-version: 22
- run: npx compose-checkup --no-fs-check --json
```

`--no-fs-check` matters in CI: your runner doesn't have `/volume1/docker/...`,
so path-existence checks would be false alarms there. Run without it on the
NAS itself, where those paths are real.

## Why not just `docker compose config`?

`docker compose config` validates the schema and resolves interpolation — and
you should still run it. compose-checkup catches the layer above that: things
that are perfectly valid YAML and valid Compose, but will bite you at 2 a.m.
(port already allocated, empty password, data in an anonymous volume,
container that never comes back after a reboot…).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Issues and PRs welcome — especially:

- **New rules** for mistakes you've actually made (include a minimal Compose
  snippet that triggers it).
- **False positives**: if a check fires on a setup that's actually fine,
  that's a bug; please report it with the relevant snippet.
- **Translations**: rule text lives in `src/i18n.js`; adding a language is one
  new catalog.

Development:

```bash
npm install
npm test
node bin/compose-checkup.js examples/bad --lang zh
```

## License

[MIT](LICENSE)

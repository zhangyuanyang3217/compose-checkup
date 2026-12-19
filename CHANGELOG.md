# Changelog

All notable changes to compose-checkup are documented here.
The format is based on [Keep a Changelog](https://keepachangelog.com/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [0.2.0] - 2026-12-19

### Added

- **`include:` support** — services, volumes, networks, secrets and configs
  from included Compose files are merged (local definitions win) and checked.
  Missing included files and include cycles are errors.
- **`extends:` support** — inherited `image`, `ports`, `volumes`,
  `environment` and more are resolved before checking, including
  `extends: {file:, service:}` pointing at another file. Missing targets
  and extends cycles are errors.
- **Secrets & configs checks** — referencing an undeclared secret/config is
  an error, and so is a top-level secret/config whose `file:` does not exist.
- **Networks check** — joining a network that is not declared in the
  top-level `networks:` section is an error.
- **Healthcheck sanity** — a healthcheck with no `test` (or `test: ["NONE"]`),
  invalid durations (`interval: soon`), and `timeout` not shorter than
  `interval` are warnings. A test-less healthcheck no longer satisfies
  `depends_on: condition: service_healthy`.
- **Port ranges** — `"8000-8010:8000-8010"` (and long-syntax
  `published: "8000-8010"`) parse correctly and conflict by overlap instead
  of being reported as invalid.
- **Profiles awareness** — services that only run under a profile get a tip
  saying so, and port/`container_name` conflicts are only reported when the
  two services can actually run at the same time.
- **Build context check** — a local `build:` context that does not exist is
  an error (remote git/URL contexts are skipped).
- **`--fix-suggestions`** — appends copy-paste fix snippets (YAML/shell) for
  findings that have one. Still read-only: nothing is ever modified.
  JSON output now also carries a `snippet` field per finding.

### Changed

- `--version` is read from `package.json` instead of being hard-coded.
- CI now tests Node 18, 20 and 22.

## [0.1.0] - 2026-12-19

### Added

- First release: read-only health check for Docker Compose files with
  plain-language English/Chinese reports and a fix for every finding.
- Checks for port conflicts, missing bind-mount paths, undefined/empty/
  required env vars, missing `env_file`, dangling `depends_on`,
  `service_healthy` without a healthcheck, duplicate `container_name`,
  `latest`/untagged images, missing restart policies, anonymous volumes,
  privileged mode, Docker socket and root mounts, dangerous capabilities,
  and host networking.
- `--json`, `--lang`, `--env-file`, `--no-fs-check`, `--strict`,
  `--no-color`; exit codes 0/1/2.

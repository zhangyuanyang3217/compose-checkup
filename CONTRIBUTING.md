# Contributing to compose-checkup

Thanks for helping make homelab stacks fail less at 2 a.m. Issues and PRs
are welcome in English or Chinese.

## The most valuable contributions

- **New rules** for mistakes you've actually made. Include a minimal Compose
  snippet that triggers the problem and explain what goes wrong in practice.
- **False positives**: if a check fires on a setup that's actually fine,
  that's a bug. Please attach the smallest snippet that reproduces it.
- **Translations**: report text lives in `src/i18n.js`; adding a language is
  one new catalog with the same rule ids.
- **Real-world stacks**: anonymized Compose files that compose-checkup
  misjudges are gold for tests.

## Development

```bash
npm install
npm test                                   # node:test, no framework
node bin/compose-checkup.js examples/bad --lang zh
node bin/compose-checkup.js examples/good
```

Requires Node.js 18+. The only runtime dependency is `yaml`.

## Adding a rule

1. Add the check in `src/check.js`. A finding is
   `{ severity, rule, service?, params }` — no human text in the analyzer.
2. Add the message (title + fix, optionally a copy-paste snippet as the
   third entry) to **both** the `en` and `zh` catalogs in `src/i18n.js`,
   under the same rule id.
3. Add a test in `test/` that triggers the rule, and one that shows the
   fixed version passing if the rule can false-positive.
4. Mention the rule in the "What it checks" table of both READMEs and in
   `CHANGELOG.md` under Unreleased.

## Ground rules

- **Read-only, always.** compose-checkup never modifies files, never talks
  to Docker, and never uses the network. PRs that change that won't merge.
- **Plain language.** Every finding explains what breaks and how to fix it,
  in words a tired homelabber understands. No jargon without explanation.
- **No false alarms by default.** When in doubt, downgrade severity or skip
  the check — a tool that cries wolf gets uninstalled.

import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze, parsePort, parseDuration } from "../src/check.js";
import { renderText, renderJson, snippetFor } from "../src/report.js";

const rules = (findings) => findings.map((f) => f.rule);
const run = (composeText, opts = {}) =>
  analyze({ composeText, envText: "", baseDir: "/base", fsCheck: false, ...opts });

test("include: services from included file are checked, local wins", () => {
  const files = {
    "/base/extra.yaml": `
services:
  cache:
    image: redis:latest
  web:
    image: nginx:1.27
    restart: unless-stopped
`,
  };
  const { findings, services } = run(
    `
include:
  - extra.yaml
services:
  web:
    image: nginx:1.27
    restart: unless-stopped
    depends_on: [cache]
`,
    { readFile: (p) => files[p] ?? null },
  );
  assert.deepEqual(services.sort(), ["cache", "web"]);
  // cache came from the include and its latest tag is caught
  assert.ok(findings.some((f) => f.rule === "image-latest" && f.service === "cache"));
  assert.ok(!rules(findings).includes("depends-missing"));
});

test("include: missing file and cycle are errors, no reader is a warning", () => {
  const missing = run("include: [nope.yaml]\nservices:\n  a: {image: 'nginx:1.27', restart: unless-stopped}\n", {
    readFile: () => null,
  });
  assert.ok(rules(missing.findings).includes("include-file-missing"));

  const noReader = run("include: [extra.yaml]\nservices:\n  a: {image: 'nginx:1.27', restart: unless-stopped}\n");
  assert.ok(rules(noReader.findings).includes("include-not-loaded"));

  const files = {
    "/base/a.yaml": "include: [b.yaml]\nservices:\n  x: {image: 'redis:7', restart: unless-stopped}\n",
    "/base/b.yaml": "include: [a.yaml]\nservices:\n  y: {image: 'redis:7', restart: unless-stopped}\n",
  };
  const cycle = run("include: [a.yaml]\nservices:\n  web: {image: 'nginx:1.27', restart: unless-stopped}\n", {
    readFile: (p) => files[p] ?? null,
    composePath: "/base/compose.yaml",
  });
  assert.ok(rules(cycle.findings).includes("include-cycle"));
});

test("extends: inherited image/restart/ports are checked, child overrides", () => {
  const { findings } = run(`
services:
  base:
    image: nginx:latest
    restart: unless-stopped
    ports: ["8080:80"]
  child:
    extends: base
  other:
    image: nginx:1.27
    restart: unless-stopped
    ports: ["8080:80"]
`);
  // child inherits image (no no-image error) and the 8080 port (conflicts with other)
  assert.ok(!findings.some((f) => f.rule === "no-image-or-build" && f.service === "child"));
  assert.ok(findings.some((f) => f.rule === "port-conflict"));
});

test("extends: missing target and external file", () => {
  const missing = run(`
services:
  a:
    extends: ghost
    restart: unless-stopped
`);
  assert.ok(rules(missing.findings).includes("extends-missing"));

  const files = {
    "/base/common.yaml": "services:\n  base:\n    image: redis:7\n    restart: unless-stopped\n",
  };
  const external = run(
    `
services:
  cache:
    extends:
      file: common.yaml
      service: base
`,
    { readFile: (p) => files[p] ?? null },
  );
  assert.equal(external.findings.length, 0, JSON.stringify(external.findings));
});

test("secrets/configs: undeclared refs and missing files are errors", () => {
  const { findings } = run(
    `
services:
  a:
    image: nginx:1.27
    restart: unless-stopped
    secrets: [db_pass, declared_secret]
    configs:
      - source: app_config
secrets:
  declared_secret:
    file: ./secrets/declared.txt
configs:
  other_config:
    file: ./configs/other.txt
`,
    { fsCheck: true, exists: () => false },
  );
  const found = rules(findings);
  assert.ok(found.includes("secret-undefined")); // db_pass
  assert.ok(found.includes("config-undefined")); // app_config
  assert.ok(found.includes("secret-file-missing")); // declared.txt
  assert.ok(found.includes("config-file-missing")); // other.txt
});

test("networks: undeclared network is an error, declared/default pass", () => {
  const { findings } = run(`
services:
  a:
    image: nginx:1.27
    restart: unless-stopped
    networks: [frontend, default]
  b:
    image: nginx:1.27
    restart: unless-stopped
    networks:
      backend:
networks:
  frontend:
`);
  const undef = findings.filter((f) => f.rule === "network-undefined");
  assert.equal(undef.length, 1);
  assert.equal(undef[0].service, "b");
});

test("healthcheck sanity: no test, bad duration, timeout >= interval", () => {
  const { findings } = run(`
services:
  a:
    image: nginx:1.27
    restart: unless-stopped
    healthcheck:
      interval: 30s
  b:
    image: nginx:1.27
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "true"]
      interval: soon
      timeout: 5s
  c:
    image: nginx:1.27
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "true"]
      interval: 10s
      timeout: 30s
  d:
    image: nginx:1.27
    restart: unless-stopped
    healthcheck:
      test: ["NONE"]
      interval: 30s
`);
  const byService = (rule) =>
    findings.filter((f) => f.rule === rule).map((f) => f.service);
  assert.deepEqual(byService("healthcheck-no-test").sort(), ["a", "d"]);
  assert.deepEqual(byService("healthcheck-bad-duration"), ["b"]);
  assert.deepEqual(byService("healthcheck-timeout-ge-interval"), ["c"]);
  assert.equal(parseDuration("1m30s"), 90);
  assert.equal(parseDuration("500ms"), 0.5);
  assert.equal(parseDuration("soon"), null);
});

test("depends service_healthy on a test-less healthcheck still errors", () => {
  const { findings } = run(`
services:
  web:
    image: nginx:1.27
    restart: unless-stopped
    depends_on:
      db:
        condition: service_healthy
  db:
    image: postgres:16
    restart: unless-stopped
    healthcheck:
      interval: 30s
`);
  assert.ok(rules(findings).includes("depends-healthy-no-healthcheck"));
});

test("port ranges parse and conflict by overlap", () => {
  assert.deepEqual(parsePort("8000-8010:8000-8010"), {
    hostIp: null, hostPort: 8000, containerPort: 8000, protocol: "tcp",
    hostPortEnd: 8010, containerPortEnd: 8010,
  });
  const { findings } = run(`
services:
  a:
    image: nginx:1.27
    restart: unless-stopped
    ports: ["8000-8010:8000-8010"]
  b:
    image: nginx:1.27
    restart: unless-stopped
    ports: ["8005:80", "9000-9010:9000-9010"]
`);
  assert.ok(!rules(findings).includes("port-invalid"));
  const conflicts = findings.filter((f) => f.rule === "port-conflict");
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].params.port, 8005);
});

test("profiles: disjoint profiles don't conflict, profile-only is a tip", () => {
  const { findings } = run(`
services:
  a:
    image: nginx:1.27
    restart: unless-stopped
    profiles: [debug]
    ports: ["8080:80"]
    container_name: web
  b:
    image: nginx:1.27
    restart: unless-stopped
    profiles: [tools]
    ports: ["8080:80"]
    container_name: web
  c:
    image: nginx:1.27
    restart: unless-stopped
    ports: ["9090:90"]
`);
  assert.ok(!rules(findings).includes("port-conflict"));
  assert.ok(!rules(findings).includes("container-name-duplicate"));
  const tips = findings.filter((f) => f.rule === "profile-only");
  assert.equal(tips.length, 2);
});

test("build context missing is an error, remote context is skipped", () => {
  const { findings } = run(
    `
services:
  a:
    build: ./app
    restart: unless-stopped
  b:
    build: https://github.com/example/app.git
    restart: unless-stopped
`,
    { fsCheck: true, exists: () => false },
  );
  const missing = findings.filter((f) => f.rule === "build-context-missing");
  assert.equal(missing.length, 1);
  assert.equal(missing[0].service, "a");
});

test("--fix-suggestions appends copy-paste snippets, JSON carries snippet", () => {
  const result = run(`
services:
  a:
    image: nginx:latest
    ports: ["8080:80"]
  b:
    image: nginx:1.27
    restart: unless-stopped
    ports: ["8080:80"]
`);
  const plain = renderText({ file: "compose.yaml", ...result }, "en", { color: false });
  assert.ok(!plain.includes("Copy-paste fix snippets"));
  const withFix = renderText(
    { file: "compose.yaml", ...result },
    "en",
    { color: false, fixSuggestions: true },
  );
  assert.match(withFix, /Copy-paste fix snippets/);
  assert.match(withFix, /restart: unless-stopped/);
  assert.match(withFix, /image: nginx:1\.0\.0/);
  const zh = renderText(
    { file: "compose.yaml", ...result },
    "zh",
    { color: false, fixSuggestions: true },
  );
  assert.match(zh, /可复制的修复片段/);
  const json = JSON.parse(renderJson({ file: "compose.yaml", ...result }, "en"));
  const noRestart = json.findings.find((f) => f.rule === "no-restart");
  assert.match(noRestart.snippet, /restart: unless-stopped/);
  assert.equal(snippetFor({ rule: "privileged", service: "a", params: {} }, "en"), null);
});

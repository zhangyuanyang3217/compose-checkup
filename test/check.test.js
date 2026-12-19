import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyze, parseEnv, parsePort, parseVolume, findInterpolations, summarize } from "../src/check.js";
import { renderText, renderJson } from "../src/report.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const rules = (findings) => findings.map((f) => f.rule);
const run = (composeText, opts = {}) =>
  analyze({ composeText, envText: "", baseDir: "/nonexistent-base", fsCheck: false, ...opts });

test("good example: no errors, no warnings", () => {
  const dir = path.join(root, "examples/good");
  const { findings } = analyze({
    composeText: readFileSync(path.join(dir, "compose.yaml"), "utf8"),
    envText: readFileSync(path.join(dir, ".env"), "utf8"),
    baseDir: dir,
  });
  const s = summarize(findings);
  assert.equal(s.errors, 0, JSON.stringify(findings, null, 2));
  assert.equal(s.warnings, 0, JSON.stringify(findings, null, 2));
});

test("bad example: catches the classic mistakes", () => {
  const dir = path.join(root, "examples/bad");
  const { findings } = analyze({
    composeText: readFileSync(path.join(dir, "compose.yaml"), "utf8"),
    envText: readFileSync(path.join(dir, ".env"), "utf8"),
    baseDir: dir,
  });
  const found = new Set(rules(findings));
  for (const expected of [
    "port-conflict",
    "bind-mount-missing",
    "env-undefined",
    "env-empty",
    "env-passthrough-undefined",
    "image-latest",
    "image-no-tag",
    "anonymous-volume",
    "volume-not-declared",
    "no-restart",
    "restart-no",
    "privileged",
    "docker-sock",
    "depends-missing",
    "depends-healthy-no-healthcheck",
  ]) {
    assert.ok(found.has(expected), `missing rule ${expected}; got ${[...found].join(", ")}`);
  }
  assert.ok(summarize(findings).errors >= 5);
});

test("yaml syntax error is located", () => {
  const { findings } = run("services:\n  web:\n   image: nginx\n  bad indent here\n");
  assert.equal(findings[0].rule, "yaml-error");
  assert.equal(findings[0].severity, "error");
  assert.ok(findings[0].params.line >= 1);
});

test("no services", () => {
  assert.deepEqual(rules(run("volumes:\n  data:\n").findings), ["no-services"]);
});

test("port conflict respects protocol and host ip", () => {
  const { findings } = run(`
services:
  a:
    image: nginx:1.27
    restart: unless-stopped
    ports: ["8080:80", "127.0.0.1:9090:90", "5353:53/udp"]
  b:
    image: nginx:1.27
    restart: unless-stopped
    ports: ["8080:81", "9090:91", "5353:53"]
`);
  const conflicts = findings.filter((f) => f.rule === "port-conflict");
  // 8080 tcp clashes; 9090 only on 127.0.0.1 vs all-interfaces also clashes;
  // 5353 udp vs tcp does not.
  assert.equal(conflicts.length, 2, JSON.stringify(conflicts));
});

test("long-syntax ports and volumes", () => {
  const { findings } = run(`
services:
  a:
    image: nginx:1.27
    restart: unless-stopped
    ports:
      - target: 80
        published: 8080
    volumes:
      - type: bind
        source: ./gone
        target: /data
  b:
    image: nginx:1.27
    restart: unless-stopped
    ports: ["8080:80"]
`, { fsCheck: true, exists: () => false });
  assert.ok(rules(findings).includes("port-conflict"));
  assert.ok(rules(findings).includes("bind-mount-missing"));
});

test("env interpolation: defaults ok, required enforced, $$ escaped", () => {
  const compose = `
services:
  a:
    image: nginx:1.27
    restart: unless-stopped
    environment:
      A: \${WITH_DEFAULT:-hello}
      B: \${REQUIRED:?must set}
      C: \$\${NOT_A_VAR}
      D: \${MISSING}
`;
  const { findings } = run(compose, { envText: "REQUIRED=\n" });
  const found = rules(findings);
  assert.ok(found.includes("env-required-missing"));
  assert.ok(found.includes("env-undefined"));
  assert.ok(!findings.some((f) => f.params.name === "WITH_DEFAULT"));
  assert.ok(!findings.some((f) => f.params.name === "NOT_A_VAR"));
});

test("image pinning: digest and version tags pass, latest/no-tag warn", () => {
  const { findings } = run(`
services:
  pinned: { image: "nginx:1.27.3", restart: unless-stopped }
  digest: { image: "nginx@sha256:abcdef", restart: unless-stopped }
  registry: { image: "ghcr.io/owner/app:v2", restart: unless-stopped }
  latest: { image: "nginx:latest", restart: unless-stopped }
  bare: { image: "redis", restart: unless-stopped }
  regport: { image: "localhost:5000/myapp", restart: unless-stopped }
`);
  const byService = Object.fromEntries(
    findings.filter((f) => f.rule.startsWith("image-")).map((f) => [f.service, f.rule]),
  );
  assert.deepEqual(byService, {
    latest: "image-latest",
    bare: "image-no-tag",
    regport: "image-no-tag",
  });
});

test("dangerous mounts and caps", () => {
  const { findings } = run(`
services:
  a:
    image: nginx:1.27
    restart: unless-stopped
    cap_add: [SYS_ADMIN, NET_ADMIN]
    network_mode: host
    volumes:
      - /:/host
      - /run/docker.sock:/run/docker.sock
`);
  const found = new Set(rules(findings));
  assert.ok(found.has("dangerous-cap"));
  assert.ok(found.has("host-network"));
  assert.ok(found.has("root-mount"));
  assert.ok(found.has("docker-sock"));
  assert.equal(findings.filter((f) => f.rule === "dangerous-cap").length, 1);
});

test("healthcheck tip only for depended-on services", () => {
  const { findings } = run(`
services:
  web:
    image: nginx:1.27
    restart: unless-stopped
    depends_on: [db]
  db:
    image: postgres:16
    restart: unless-stopped
  lonely:
    image: redis:7
    restart: unless-stopped
`);
  const tips = findings.filter((f) => f.rule === "healthcheck-missing");
  assert.equal(tips.length, 1);
  assert.equal(tips[0].service, "db");
});

test("env_file missing is an error, optional env_file is not", () => {
  const { findings } = run(
    `
services:
  a:
    image: nginx:1.27
    restart: unless-stopped
    env_file: [.env.missing]
  b:
    image: nginx:1.27
    restart: unless-stopped
    env_file:
      - path: .env.optional
        required: false
`,
    { fsCheck: true, exists: () => false },
  );
  const missing = findings.filter((f) => f.rule === "env-file-missing");
  assert.equal(missing.length, 1);
  assert.equal(missing[0].service, "a");
});

test("duplicate container_name", () => {
  const { findings } = run(`
services:
  a: { image: "nginx:1.27", restart: unless-stopped, container_name: web }
  b: { image: "nginx:1.27", restart: unless-stopped, container_name: web }
`);
  assert.ok(rules(findings).includes("container-name-duplicate"));
});

test("parse helpers", () => {
  assert.deepEqual(parsePort("127.0.0.1:8080:80/udp"), {
    hostIp: "127.0.0.1", hostPort: 8080, containerPort: 80, protocol: "udp",
  });
  assert.equal(parsePort("not-a-port"), null);
  assert.equal(parseVolume("./data:/data:ro").type, "bind");
  assert.equal(parseVolume("named:/data").type, "volume");
  assert.equal(parseVolume("/only-target").source, null);
  const env = parseEnv('# c\nexport A=1\nB="two words"\nC=\nD=val # comment\n');
  assert.equal(env.get("A"), "1");
  assert.equal(env.get("B"), "two words");
  assert.equal(env.get("C"), "");
  assert.equal(env.get("D"), "val");
  assert.equal(findInterpolations("$${ESCAPED} ${REAL}").length, 1);
});

test("reports render in both languages and as JSON", () => {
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
  const en = renderText({ file: "compose.yaml", ...result }, "en", { color: false });
  const zh = renderText({ file: "compose.yaml", ...result }, "zh", { color: false });
  assert.match(en, /port is already allocated/);
  assert.match(zh, /端口 8080\/tcp/);
  const json = JSON.parse(renderJson({ file: "compose.yaml", ...result }, "en"));
  assert.equal(json.summary.errors, 1);
  assert.ok(json.findings.every((f) => f.message && f.fix));
});

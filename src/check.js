// Core analysis for compose-checkup.
//
// Pure and read-only: takes the Compose file text (+ optional .env text) and
// returns findings. It never writes files and never talks to Docker.
//
// A finding is { severity, rule, service?, params } — human-readable text is
// rendered from src/i18n.js so reports can be English or Chinese.

import { existsSync } from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 };

// Bind mounts whose path looks like application data — worth a backup nudge.
const DATA_PATH_RE =
  /(^|[/_-])(data|db|database|storage|uploads?|media|photos?|library|config|appdata)([/_-]|$)/i;

function finding(severity, rule, params = {}, service = undefined) {
  return { severity, rule, service, params };
}

/** Parse .env text into a Map. Handles quotes, `export `, comments. */
export function parseEnv(text) {
  const vars = new Map();
  if (!text) return vars;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/);
    if (!m) continue;
    let value = m[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "").trim();
    }
    vars.set(m[1], value);
  }
  return vars;
}

/**
 * Find ${VAR...} / $VAR interpolation references in raw Compose text.
 * Returns [{ name, required, hasDefault }]. `$$` is an escaped dollar.
 */
export function findInterpolations(text) {
  const refs = [];
  const seen = new Set();
  const re = /\$\$|\$\{([A-Za-z_][A-Za-z0-9_]*)(:?[-+?])?[^}]*\}|\$([A-Za-z_][A-Za-z0-9_]*)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[0] === "$$") continue;
    const name = m[1] || m[3];
    const op = m[2] || "";
    const entry = {
      name,
      required: op.endsWith("?"),
      hasDefault: op.endsWith("-") || op.endsWith("+"),
    };
    const key = `${name}|${entry.required}|${entry.hasDefault}`;
    if (!seen.has(key)) {
      seen.add(key);
      refs.push(entry);
    }
  }
  return refs;
}

/** Parse one ports: entry into { hostIp, hostPort, containerPort, protocol } or null. */
export function parsePort(entry) {
  if (typeof entry === "number") {
    // Bare container port: host port is random, can't conflict deterministically.
    return { hostIp: null, hostPort: null, containerPort: entry, protocol: "tcp" };
  }
  if (entry && typeof entry === "object") {
    // Long syntax: { target, published, host_ip, protocol }
    // `published` may be a range string like "8000-8010".
    const published = entry.published;
    const range =
      typeof published === "string" ? published.match(/^(\d+)-(\d+)$/) : null;
    const result = {
      hostIp: entry.host_ip || null,
      hostPort:
        published === undefined ? null : range ? Number(range[1]) : Number(published),
      containerPort: Number(entry.target),
      protocol: (entry.protocol || "tcp").toLowerCase(),
    };
    if (range) result.hostPortEnd = Number(range[2]);
    if (Number.isNaN(result.hostPort) || Number.isNaN(result.containerPort)) return null;
    return result;
  }
  if (typeof entry !== "string") return null;
  let s = entry.trim();
  let protocol = "tcp";
  const protoMatch = s.match(/\/(tcp|udp|sctp)$/i);
  if (protoMatch) {
    protocol = protoMatch[1].toLowerCase();
    s = s.slice(0, -protoMatch[0].length);
  }
  // Strip interpolation so ${PORT:-8080}:80 still parses by its default.
  s = s.replace(/\$\{[A-Za-z_][A-Za-z0-9_]*:-([^}]*)\}/g, "$1");
  if (s.includes("${") || s.includes("$")) return null; // can't know statically
  const parts = s.split(":");
  const isPort = (v) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 65535;
  // A port or inclusive range "8000-8010" -> {start, end} or null.
  const portRange = (v) => {
    const m = String(v).match(/^(\d+)(?:-(\d+))?$/);
    if (!m || !isPort(m[1]) || (m[2] && !isPort(m[2]))) return null;
    const start = Number(m[1]);
    const end = m[2] ? Number(m[2]) : start;
    return end >= start ? { start, end } : null;
  };
  const withRange = (base, host, container) => {
    if (host && host.end > host.start) base.hostPortEnd = host.end;
    if (container && container.end > container.start) base.containerPortEnd = container.end;
    return base;
  };
  if (parts.length === 1 && portRange(parts[0])) {
    const c = portRange(parts[0]);
    return withRange(
      { hostIp: null, hostPort: null, containerPort: c.start, protocol },
      null,
      c,
    );
  }
  if (parts.length === 2 && portRange(parts[0]) && portRange(parts[1])) {
    const h = portRange(parts[0]);
    const c = portRange(parts[1]);
    return withRange(
      { hostIp: null, hostPort: h.start, containerPort: c.start, protocol },
      h,
      c,
    );
  }
  if (parts.length === 3 && portRange(parts[1]) && portRange(parts[2])) {
    const h = portRange(parts[1]);
    const c = portRange(parts[2]);
    return withRange(
      { hostIp: parts[0], hostPort: h.start, containerPort: c.start, protocol },
      h,
      c,
    );
  }
  // IPv6 host_ip form [::1]:8080:80
  const v6 = s.match(/^\[([^\]]+)\]:(\d+):(\d+)$/);
  if (v6) {
    return { hostIp: v6[1], hostPort: Number(v6[2]), containerPort: Number(v6[3]), protocol };
  }
  return null;
}

/** Parse one volumes: entry into { source, target, readOnly } (source null = anonymous). */
export function parseVolume(entry) {
  if (entry && typeof entry === "object") {
    return {
      source: entry.source ?? null,
      target: entry.target ?? "",
      type: entry.type || (entry.source ? "volume" : "volume"),
      readOnly: Boolean(entry.read_only),
    };
  }
  if (typeof entry !== "string") return null;
  // Windows paths (C:\...) contain a colon; keep them intact as the source.
  const win = entry.match(/^([A-Za-z]:[\\/][^:]*):(.+)$/);
  const parts = win ? [win[1], ...win[2].split(":")] : entry.split(":");
  if (parts.length === 1) return { source: null, target: parts[0], type: "volume", readOnly: false };
  const [source, target, mode = ""] = parts;
  const isBind = /^[./~]/.test(source) || source.includes("/") || /^[A-Za-z]:/.test(source);
  return { source, target, type: isBind ? "bind" : "volume", readOnly: /\bro\b/.test(mode) };
}

function imageTagInfo(image) {
  if (typeof image !== "string" || image.includes("$")) return null;
  if (image.includes("@sha256:")) return { pinned: true };
  const lastSegment = image.split("/").pop();
  const colon = lastSegment.lastIndexOf(":");
  if (colon === -1) return { pinned: false, kind: "no-tag", example: `${image}:1.0.0` };
  const tag = lastSegment.slice(colon + 1);
  if (tag === "latest") {
    return { pinned: false, kind: "latest", example: `${image.slice(0, image.length - tag.length)}1.0.0` };
  }
  return { pinned: true };
}

function dependsOnEntries(service) {
  const dep = service.depends_on;
  if (!dep) return [];
  if (Array.isArray(dep)) return dep.map((name) => ({ name: String(name), condition: null }));
  if (typeof dep === "object") {
    return Object.entries(dep).map(([name, cfg]) => ({
      name,
      condition: cfg && typeof cfg === "object" ? cfg.condition || null : null,
    }));
  }
  return [];
}

function envEntries(service) {
  const env = service.environment;
  if (!env) return [];
  if (Array.isArray(env)) {
    return env.map((item) => {
      const s = String(item);
      const eq = s.indexOf("=");
      return eq === -1
        ? { name: s, value: undefined } // pass-through from host/.env
        : { name: s.slice(0, eq), value: s.slice(eq + 1) };
    });
  }
  if (typeof env === "object") {
    return Object.entries(env).map(([name, value]) => ({
      name,
      value: value === null || value === undefined ? undefined : String(value),
    }));
  }
  return [];
}

/** Parse a Compose duration ("30s", "1m30s", "500ms") to seconds, or null. */
export function parseDuration(value) {
  if (typeof value === "number") return value; // bare number = seconds in some fields
  if (typeof value !== "string") return null;
  const s = value.trim();
  if (!/^(\d+(?:\.\d+)?(us|µs|ms|s|m|h))+$/.test(s)) return null;
  const unit = { us: 1e-6, "µs": 1e-6, ms: 1e-3, s: 1, m: 60, h: 3600 };
  let total = 0;
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)(us|µs|ms|s|m|h)/g)) {
    total += Number(m[1]) * unit[m[2]];
  }
  return total;
}

/** A healthcheck that will actually run (not disabled / NONE / test-less). */
export function hasEffectiveHealthcheck(service) {
  const hc = service && typeof service === "object" ? service.healthcheck : null;
  if (!hc || typeof hc !== "object" || hc.disable === true) return false;
  const test = hc.test;
  if (test === undefined || test === null || test === "") return false;
  if (Array.isArray(test)) {
    if (test.length === 0) return false;
    if (String(test[0]).toUpperCase() === "NONE") return false;
  }
  return true;
}

function profilesOf(service) {
  if (!service || typeof service !== "object" || !Array.isArray(service.profiles)) return [];
  return service.profiles.map(String);
}

/** Can two services ever run at the same time, given their profiles? */
function canCoexist(a, b) {
  const pa = profilesOf(a);
  const pb = profilesOf(b);
  if (pa.length === 0 || pb.length === 0) return true;
  return pa.some((p) => pb.includes(p));
}

function mergeService(parent, child) {
  const merged = { ...parent, ...child };
  // environment: merge by name, child wins
  if (parent.environment !== undefined && child.environment !== undefined) {
    const env = {};
    for (const e of envEntries(parent)) env[e.name] = e.value;
    for (const e of envEntries(child)) env[e.name] = e.value;
    merged.environment = env;
  }
  // list-ish keys: parent entries plus child's, de-duplicated
  for (const key of ["ports", "volumes", "expose", "env_file", "secrets", "configs"]) {
    if (Array.isArray(parent[key]) && Array.isArray(child[key])) {
      const seen = new Set();
      merged[key] = [...parent[key], ...child[key]].filter((item) => {
        const k = JSON.stringify(item);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    }
  }
  if (
    parent.depends_on && typeof parent.depends_on === "object" && !Array.isArray(parent.depends_on) &&
    child.depends_on && typeof child.depends_on === "object" && !Array.isArray(child.depends_on)
  ) {
    merged.depends_on = { ...parent.depends_on, ...child.depends_on };
  }
  delete merged.extends;
  return merged;
}

/**
 * Analyze a Compose file.
 * @param {object} opts
 * @param {string} opts.composeText  raw YAML text
 * @param {string} [opts.envText]    raw .env text ("" if none)
 * @param {string} [opts.baseDir]    directory the Compose file lives in (for path checks)
 * @param {boolean} [opts.fsCheck]   check bind-mount/env_file paths exist (default true)
 * @param {(p:string)=>boolean} [opts.exists]  injectable existence check (tests)
 * @param {(p:string)=>(string|null)} [opts.readFile]  read an included/extended
 *        Compose file by absolute path; null = could not read. When omitted,
 *        `include:`/`extends: {file:}` cannot be resolved and are reported.
 * @param {string} [opts.composePath]  absolute path of the main file (cycle checks)
 * @returns {{findings: object[], serviceCount: number, services: string[]}}
 */
export function analyze({
  composeText,
  envText = "",
  baseDir = ".",
  fsCheck = true,
  exists = existsSync,
  readFile = null,
  composePath = null,
}) {
  const findings = [];
  const env = parseEnv(envText);

  let doc;
  try {
    doc = parseYaml(composeText);
  } catch (err) {
    const pos = err.linePos?.[0] || {};
    findings.push(
      finding("error", "yaml-error", {
        line: pos.line ?? "?",
        column: pos.col ?? "?",
        detail: String(err.message || err).split("\n")[0],
      }),
    );
    return { findings, serviceCount: 0, services: [] };
  }

  if (!doc || typeof doc !== "object") {
    findings.push(finding("error", "no-services"));
    return { findings, serviceCount: 0, services: [] };
  }

  // --- resolve top-level `include:` (merged under the local file) ---
  const allTexts = [composeText];
  const loadDoc = (absPath, displayPath) => {
    if (!readFile) {
      findings.push(finding("warning", "include-not-loaded", { path: displayPath }));
      return null;
    }
    const text = readFile(absPath);
    if (text === null || text === undefined) {
      findings.push(finding("error", "include-file-missing", { path: displayPath }));
      return null;
    }
    allTexts.push(text);
    try {
      const parsed = parseYaml(text);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (err) {
      const pos = err.linePos?.[0] || {};
      findings.push(
        finding("error", "yaml-error", {
          line: pos.line ?? "?",
          column: pos.col ?? "?",
          detail: `${displayPath}: ${String(err.message || err).split("\n")[0]}`,
        }),
      );
      return null;
    }
  };

  const resolveIncludes = (current, dir, seen) => {
    if (!current.include) return current;
    const merged = { ...current };
    delete merged.include;
    for (const entry of [].concat(current.include)) {
      const paths =
        typeof entry === "string"
          ? [entry]
          : [].concat(entry?.path || []);
      const projectDir =
        entry && typeof entry === "object" && entry.project_directory
          ? path.resolve(dir, String(entry.project_directory))
          : dir;
      for (const p of paths) {
        const abs = path.resolve(projectDir, String(p));
        if (seen.has(abs)) {
          findings.push(finding("error", "include-cycle", { path: String(p) }));
          continue;
        }
        const included = loadDoc(abs, String(p));
        if (!included) continue;
        const resolved = resolveIncludes(included, path.dirname(abs), new Set([...seen, abs]));
        for (const key of ["services", "volumes", "networks", "secrets", "configs"]) {
          if (resolved[key] && typeof resolved[key] === "object") {
            merged[key] = { ...resolved[key], ...(merged[key] || {}) };
          }
        }
      }
    }
    return merged;
  };

  const seenFiles = new Set(composePath ? [path.resolve(composePath)] : []);
  doc = resolveIncludes(doc, baseDir, seenFiles);

  let services =
    doc.services && typeof doc.services === "object" ? doc.services : null;
  if (!services || Object.keys(services).length === 0) {
    findings.push(finding("error", "no-services"));
    return { findings, serviceCount: 0, services: [] };
  }

  // --- resolve `extends:` so inherited image/ports/volumes are checked ---
  const resolveExtends = (name, service, seen) => {
    if (!service || typeof service !== "object" || !service.extends) return service;
    const ext =
      typeof service.extends === "string"
        ? { service: service.extends }
        : service.extends;
    const parentName = ext?.service ? String(ext.service) : null;
    if (!parentName) return service;
    let parent = null;
    let parentKey = parentName;
    if (ext.file) {
      const abs = path.resolve(baseDir, String(ext.file));
      parentKey = `${abs}#${parentName}`;
      const parentDoc = loadDoc(abs, String(ext.file));
      parent = parentDoc?.services?.[parentName] ?? null;
      if (parentDoc && !parent) {
        findings.push(
          finding("error", "extends-missing", { service: name, other: parentName, file: String(ext.file) }, name),
        );
        return { ...service, extends: undefined };
      }
      if (!parentDoc) return { ...service, extends: undefined };
    } else {
      parent = services[parentName] ?? null;
      if (!parent) {
        findings.push(
          finding("error", "extends-missing", { service: name, other: parentName, file: "" }, name),
        );
        return { ...service, extends: undefined };
      }
    }
    if (seen.has(parentKey)) {
      findings.push(finding("error", "extends-cycle", { service: name, other: parentName }, name));
      return { ...service, extends: undefined };
    }
    const resolvedParent = resolveExtends(parentName, parent, new Set([...seen, parentKey]));
    return mergeService(
      resolvedParent && typeof resolvedParent === "object" ? resolvedParent : {},
      service,
    );
  };
  services = Object.fromEntries(
    Object.entries(services).map(([name, svc]) => [name, resolveExtends(name, svc, new Set([name]))]),
  );

  const serviceNames = Object.keys(services);
  const declaredVolumes = new Set(
    doc.volumes && typeof doc.volumes === "object" ? Object.keys(doc.volumes) : [],
  );
  const declaredNetworks = new Set(
    doc.networks && typeof doc.networks === "object" ? Object.keys(doc.networks) : [],
  );
  const declaredSecrets =
    doc.secrets && typeof doc.secrets === "object" ? doc.secrets : {};
  const declaredConfigs =
    doc.configs && typeof doc.configs === "object" ? doc.configs : {};

  // --- top-level secrets/configs backed by files that must exist ---
  for (const [kind, declared] of [["secret", declaredSecrets], ["config", declaredConfigs]]) {
    for (const [name, cfg] of Object.entries(declared)) {
      if (!cfg || typeof cfg !== "object" || !cfg.file) continue;
      const file = String(cfg.file);
      if (file.includes("$")) continue;
      if (fsCheck && !exists(path.resolve(baseDir, file))) {
        findings.push(finding("error", `${kind}-file-missing`, { name, path: file }));
      }
    }
  }

  // --- interpolation variables vs .env (main + included/extended files) ---
  const seenRefs = new Set();
  for (const ref of allTexts.flatMap((text) => findInterpolations(text))) {
    const refKey = `${ref.name}|${ref.required}|${ref.hasDefault}`;
    if (seenRefs.has(refKey)) continue;
    seenRefs.add(refKey);
    const defined = env.has(ref.name);
    const value = env.get(ref.name);
    if (ref.required && (!defined || value === "")) {
      findings.push(finding("error", "env-required-missing", { name: ref.name, example: "${" + ref.name + ":?...}" }));
    } else if (!defined && !ref.hasDefault) {
      findings.push(finding("error", "env-undefined", { name: ref.name, example: "${" + ref.name + ":-fallback}" }));
    } else if (defined && value === "" && !ref.hasDefault) {
      findings.push(finding("warning", "env-empty", { name: ref.name }));
    }
  }

  const publishedPorts = []; // {service, serviceDef, hostIp, hostPort, hostPortEnd, protocol}
  const containerNames = []; // {service, serviceDef, name}
  const dependedOn = new Set();

  for (const [name, rawService] of Object.entries(services)) {
    const service = rawService && typeof rawService === "object" ? rawService : null;
    if (!service) {
      findings.push(finding("error", "service-not-map", { service: name }, name));
      continue;
    }

    if (!service.image && !service.build) {
      findings.push(finding("error", "no-image-or-build", { service: name }, name));
    }

    // profiles: won't start on a plain `docker compose up`
    const profiles = profilesOf(service);
    if (profiles.length > 0) {
      findings.push(
        finding("info", "profile-only", { service: name, profiles: profiles.join(", ") }, name),
      );
    }

    // build context must exist (local paths only)
    if (service.build) {
      const context =
        typeof service.build === "string" ? service.build : service.build.context;
      if (
        context &&
        !String(context).includes("$") &&
        !/^(https?:|git@|git:\/\/)/.test(String(context)) &&
        fsCheck &&
        !exists(path.resolve(baseDir, String(context)))
      ) {
        findings.push(
          finding("error", "build-context-missing", { service: name, path: String(context) }, name),
        );
      }
    }

    // healthcheck sanity
    const hc = service.healthcheck;
    if (hc && typeof hc === "object" && hc.disable !== true) {
      if (!hasEffectiveHealthcheck(service)) {
        findings.push(finding("warning", "healthcheck-no-test", { service: name }, name));
      }
      const durations = {};
      for (const field of ["interval", "timeout", "start_period", "start_interval"]) {
        if (hc[field] === undefined) continue;
        const seconds = parseDuration(hc[field]);
        if (seconds === null) {
          findings.push(
            finding(
              "warning",
              "healthcheck-bad-duration",
              { service: name, field, value: String(hc[field]) },
              name,
            ),
          );
        } else {
          durations[field] = seconds;
        }
      }
      if (
        durations.interval !== undefined &&
        durations.timeout !== undefined &&
        durations.timeout >= durations.interval
      ) {
        findings.push(
          finding(
            "warning",
            "healthcheck-timeout-ge-interval",
            { service: name, interval: String(hc.interval), timeout: String(hc.timeout) },
            name,
          ),
        );
      }
    }

    // secrets / configs references must be declared at top level
    for (const [kind, declared] of [["secret", declaredSecrets], ["config", declaredConfigs]]) {
      for (const entry of [].concat(service[`${kind}s`] || [])) {
        const source =
          typeof entry === "string" ? entry : entry?.source;
        if (!source || String(source).includes("$")) continue;
        if (!(String(source) in declared)) {
          findings.push(
            finding("error", `${kind}-undefined`, { service: name, name: String(source) }, name),
          );
        }
      }
    }

    // networks referenced must be declared (Compose errors otherwise)
    const networkNames = Array.isArray(service.networks)
      ? service.networks.map(String)
      : service.networks && typeof service.networks === "object"
        ? Object.keys(service.networks)
        : [];
    for (const net of networkNames) {
      if (net === "default" || net.includes("$")) continue;
      if (!declaredNetworks.has(net)) {
        findings.push(
          finding("error", "network-undefined", { service: name, name: net }, name),
        );
      }
    }

    // image pinning
    const tag = imageTagInfo(service.image);
    if (tag && !tag.pinned) {
      findings.push(
        finding(
          "warning",
          tag.kind === "latest" ? "image-latest" : "image-no-tag",
          { service: name, image: service.image, example: tag.example },
          name,
        ),
      );
    }

    // restart policy
    if (service.restart === undefined) {
      findings.push(finding("warning", "no-restart", { service: name }, name));
    } else if (service.restart === "no" || service.restart === false) {
      findings.push(finding("warning", "restart-no", { service: name }, name));
    }

    // privilege / isolation
    if (service.privileged === true) {
      findings.push(finding("warning", "privileged", { service: name }, name));
    }
    for (const cap of [].concat(service.cap_add || [])) {
      if (/^(ALL|SYS_ADMIN)$/i.test(String(cap))) {
        findings.push(finding("warning", "dangerous-cap", { service: name, cap }, name));
      }
    }
    if (service.network_mode === "host") {
      findings.push(finding("warning", "host-network", { service: name }, name));
    }

    // container_name duplicates (only if the two can run at the same time)
    if (service.container_name) {
      const cname = String(service.container_name);
      const clash = containerNames.find(
        (c) => c.name === cname && c.service !== name && canCoexist(c.serviceDef, service),
      );
      if (clash) {
        findings.push(
          finding(
            "error",
            "container-name-duplicate",
            { service: clash.service, other: name, name: cname },
            name,
          ),
        );
      }
      containerNames.push({ service: name, serviceDef: service, name: cname });
    }

    // ports
    for (const entry of [].concat(service.ports || [])) {
      const port = parsePort(entry);
      if (!port) {
        findings.push(
          finding("warning", "port-invalid", { service: name, value: String(entry) }, name),
        );
        continue;
      }
      if (port.hostPort === null) continue;
      const hostEnd = port.hostPortEnd ?? port.hostPort;
      const clash = publishedPorts.find(
        (p) =>
          p.service !== name &&
          p.protocol === port.protocol &&
          p.hostPort <= hostEnd &&
          port.hostPort <= p.hostPortEnd &&
          (!p.hostIp || !port.hostIp || p.hostIp === port.hostIp) &&
          canCoexist(p.serviceDef, service),
      );
      if (clash) {
        const overlapStart = Math.max(clash.hostPort, port.hostPort);
        const overlapEnd = Math.min(clash.hostPortEnd, hostEnd);
        findings.push(
          finding(
            "error",
            "port-conflict",
            {
              service: clash.service,
              other: name,
              port: overlapStart,
              portLabel:
                overlapEnd > overlapStart ? `${overlapStart}-${overlapEnd}` : String(overlapStart),
              protocol: port.protocol,
              containerPort: port.containerPort,
              suggestion: overlapEnd + 1,
            },
            name,
          ),
        );
      }
      publishedPorts.push({
        service: name,
        serviceDef: service,
        hostIp: port.hostIp,
        hostPort: port.hostPort,
        hostPortEnd: hostEnd,
        protocol: port.protocol,
        containerPort: port.containerPort,
      });
    }

    // volumes
    for (const entry of [].concat(service.volumes || [])) {
      const vol = parseVolume(entry);
      if (!vol) continue;
      const source = vol.source === null ? null : String(vol.source);
      if (source && /(^|\/)docker\.sock$/.test(source)) {
        findings.push(finding("warning", "docker-sock", { service: name, path: source }, name));
        continue;
      }
      if (source === "/") {
        findings.push(finding("warning", "root-mount", { service: name }, name));
        continue;
      }
      if (!source) {
        findings.push(
          finding("warning", "anonymous-volume", { service: name, target: vol.target }, name),
        );
        continue;
      }
      if (vol.type === "bind") {
        const expanded = source.startsWith("~/")
          ? path.join(process.env.HOME || "~", source.slice(2))
          : source;
        const resolved = path.isAbsolute(expanded)
          ? expanded
          : path.resolve(baseDir, expanded);
        if (fsCheck && !source.includes("$") && !exists(resolved)) {
          findings.push(
            finding("error", "bind-mount-missing", { service: name, path: source }, name),
          );
        } else if (DATA_PATH_RE.test(source) || DATA_PATH_RE.test(String(vol.target))) {
          findings.push(
            finding("info", "bind-mount-backup", { service: name, path: source }, name),
          );
        }
      } else if (!declaredVolumes.has(source) && !source.includes("$")) {
        findings.push(
          finding("info", "volume-not-declared", { service: name, name: source }, name),
        );
      }
    }

    // env_file existence
    for (const entry of [].concat(service.env_file || [])) {
      const file = typeof entry === "string" ? entry : entry?.path;
      if (!file || String(file).includes("$")) continue;
      const required = typeof entry === "object" ? entry.required !== false : true;
      if (fsCheck && required && !exists(path.resolve(baseDir, String(file)))) {
        findings.push(
          finding("error", "env-file-missing", { service: name, path: String(file) }, name),
        );
      }
    }

    // environment pass-through / empty values
    for (const { name: varName, value } of envEntries(service)) {
      if (value === undefined && !env.has(varName)) {
        findings.push(
          finding(
            "warning",
            "env-passthrough-undefined",
            { service: name, name: varName },
            name,
          ),
        );
      }
    }

    // depends_on targets
    for (const dep of dependsOnEntries(service)) {
      dependedOn.add(dep.name);
      if (!serviceNames.includes(dep.name)) {
        findings.push(
          finding("error", "depends-missing", { service: name, other: dep.name }, name),
        );
      } else if (dep.condition === "service_healthy") {
        const target = services[dep.name];
        if (!hasEffectiveHealthcheck(target)) {
          findings.push(
            finding(
              "error",
              "depends-healthy-no-healthcheck",
              { service: name, other: dep.name },
              name,
            ),
          );
        }
      }
    }
  }

  // healthcheck tips for services others depend on
  for (const name of dependedOn) {
    const service = services[name];
    if (service && typeof service === "object" && !hasEffectiveHealthcheck(service)) {
      const alreadyError = findings.some(
        (f) => f.rule === "depends-healthy-no-healthcheck" && f.params.other === name,
      );
      if (!alreadyError) {
        findings.push(finding("info", "healthcheck-missing", { service: name }, name));
      }
    }
  }

  findings.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      String(a.service || "").localeCompare(String(b.service || "")) ||
      a.rule.localeCompare(b.rule),
  );

  return { findings, serviceCount: serviceNames.length, services: serviceNames };
}

export function summarize(findings) {
  return {
    errors: findings.filter((f) => f.severity === "error").length,
    warnings: findings.filter((f) => f.severity === "warning").length,
    infos: findings.filter((f) => f.severity === "info").length,
  };
}

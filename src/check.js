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
    const published = entry.published;
    return {
      hostIp: entry.host_ip || null,
      hostPort: published === undefined ? null : Number(published),
      containerPort: Number(entry.target),
      protocol: (entry.protocol || "tcp").toLowerCase(),
    };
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
  if (parts.length === 1 && isPort(parts[0])) {
    return { hostIp: null, hostPort: null, containerPort: Number(parts[0]), protocol };
  }
  if (parts.length === 2 && isPort(parts[0]) && isPort(parts[1])) {
    return { hostIp: null, hostPort: Number(parts[0]), containerPort: Number(parts[1]), protocol };
  }
  if (parts.length === 3 && isPort(parts[1]) && isPort(parts[2])) {
    return { hostIp: parts[0], hostPort: Number(parts[1]), containerPort: Number(parts[2]), protocol };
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

/**
 * Analyze a Compose file.
 * @param {object} opts
 * @param {string} opts.composeText  raw YAML text
 * @param {string} [opts.envText]    raw .env text ("" if none)
 * @param {string} [opts.baseDir]    directory the Compose file lives in (for path checks)
 * @param {boolean} [opts.fsCheck]   check bind-mount/env_file paths exist (default true)
 * @param {(p:string)=>boolean} [opts.exists]  injectable existence check (tests)
 * @returns {{findings: object[], serviceCount: number, services: string[]}}
 */
export function analyze({ composeText, envText = "", baseDir = ".", fsCheck = true, exists = existsSync }) {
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

  const services =
    doc && typeof doc === "object" && doc.services && typeof doc.services === "object"
      ? doc.services
      : null;
  if (!services || Object.keys(services).length === 0) {
    findings.push(finding("error", "no-services"));
    return { findings, serviceCount: 0, services: [] };
  }

  const serviceNames = Object.keys(services);
  const declaredVolumes = new Set(
    doc.volumes && typeof doc.volumes === "object" ? Object.keys(doc.volumes) : [],
  );

  // --- interpolation variables vs .env ---
  for (const ref of findInterpolations(composeText)) {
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

  const publishedPorts = new Map(); // "ip|port|proto" -> {service, containerPort}
  const containerNames = new Map();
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

    // container_name duplicates
    if (service.container_name) {
      const cname = String(service.container_name);
      if (containerNames.has(cname)) {
        findings.push(
          finding(
            "error",
            "container-name-duplicate",
            { service: containerNames.get(cname), other: name, name: cname },
            name,
          ),
        );
      } else {
        containerNames.set(cname, name);
      }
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
      const clash = [...publishedPorts.values()].find(
        (p) =>
          p.hostPort === port.hostPort &&
          p.protocol === port.protocol &&
          (!p.hostIp || !port.hostIp || p.hostIp === port.hostIp),
      );
      if (clash && clash.service !== name) {
        findings.push(
          finding(
            "error",
            "port-conflict",
            {
              service: clash.service,
              other: name,
              port: port.hostPort,
              protocol: port.protocol,
              containerPort: port.containerPort,
              suggestion: port.hostPort + 1,
            },
            name,
          ),
        );
      } else if (!clash) {
        publishedPorts.set(`${name}|${port.hostIp || "*"}|${port.hostPort}|${port.protocol}`, {
          service: name,
          hostIp: port.hostIp,
          hostPort: port.hostPort,
          protocol: port.protocol,
          containerPort: port.containerPort,
        });
      }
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
        if (!target || typeof target !== "object" || !target.healthcheck) {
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
    if (service && typeof service === "object" && !service.healthcheck) {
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

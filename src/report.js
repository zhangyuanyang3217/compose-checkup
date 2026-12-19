import { messages, snippets, format } from "./i18n.js";
import { summarize } from "./check.js";

const COLORS = { error: "\x1b[31m", warning: "\x1b[33m", info: "\x1b[36m" };
const ICONS = { error: "✖", warning: "⚠", info: "ℹ" };
const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";
const DIM = "\x1b[2m";

/** Copy-paste fix snippet for a finding, or null when the rule has none. */
export function snippetFor(finding, lang) {
  const t = messages[lang];
  const template = t.rules[finding.rule]?.[2] || snippets[finding.rule];
  if (!template) return null;
  return format(template, { service: finding.service ?? "", ...finding.params });
}

export function renderText(
  { file, findings, serviceCount },
  lang,
  { color = true, fixSuggestions = false } = {},
) {
  const t = messages[lang];
  const paint = (code, s) => (color ? `${code}${s}${RESET}` : s);
  const counts = summarize(findings);
  const lines = [];
  lines.push(paint(BOLD, `🩺 ${t.title}`));
  lines.push(paint(DIM, format(t.checking, { file })));
  lines.push("");

  if (findings.length === 0) {
    lines.push(t.allGood);
  } else {
    for (const f of findings) {
      const [title, fix] = t.rules[f.rule] || [f.rule, ""];
      const badge = paint(COLORS[f.severity], `${ICONS[f.severity]} ${t.severity[f.severity]}`);
      lines.push(`${badge}  ${format(title, f.params)}`);
      if (fix) lines.push(`   ${paint(DIM, `${t.fixLabel}:`)} ${format(fix, f.params)}`);
      lines.push("");
    }
  }

  lines.push(
    paint(
      counts.errors ? COLORS.error : BOLD,
      format(t.summary, { ...counts, services: serviceCount }),
    ),
  );

  if (fixSuggestions) {
    const withSnippets = findings
      .map((f) => ({ f, snippet: snippetFor(f, lang) }))
      .filter((x) => x.snippet);
    if (withSnippets.length > 0) {
      lines.push("");
      lines.push(paint(BOLD, t.fixSuggestionsTitle));
      for (const { f, snippet } of withSnippets) {
        lines.push("");
        lines.push(paint(DIM, `# ${f.rule}${f.service ? ` (${f.service})` : ""}`));
        lines.push(snippet);
      }
    }
  }
  return lines.join("\n");
}

export function renderJson({ file, findings, serviceCount }, lang) {
  const t = messages[lang];
  return JSON.stringify(
    {
      file,
      serviceCount,
      summary: summarize(findings),
      findings: findings.map((f) => {
        const [title, fix] = t.rules[f.rule] || [f.rule, ""];
        return {
          severity: f.severity,
          rule: f.rule,
          service: f.service ?? null,
          message: format(title, f.params),
          fix: format(fix, f.params),
          snippet: snippetFor(f, lang),
          params: f.params,
        };
      }),
    },
    null,
    2,
  );
}

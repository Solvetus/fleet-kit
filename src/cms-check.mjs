/**
 * @solvetus/fleet-kit/cms-check: static check that a Sveltia CMS site is
 * "savable" and that a CMS save cannot change content. Reads the site's
 * Sveltia config.yml and every content file it names. Returns an array of
 * problem strings (empty = pass); bin/cms-check.mjs exits 1 on any.
 *
 *   savable     a field Sveltia treats as required is empty, so the entry cannot be saved;
 *               list min/max, string pattern, number min/max and select options are checked too
 *   declared    a key in a content file that config.yml does not declare: Sveltia drops it on save
 *   comments    a `#` comment in a YAML file or in front matter: Sveltia drops it on save; after a plain
 *               (unquoted) value on the same line it is named as text cut short ("a ' #' ends a plain YAML value")
 *   whitespace  a string with whitespace at either edge (NBSP and U+202F included): Sveltia trims it
 *
 * Sveltia semantics used (5.x): `required` defaults to true (an array names the
 * locales); empty = null, "", [] or {}; with i18n on, a field is checked in the
 * default locale, and in the other locales only when `i18n: true`; an optional
 * object or list that is empty is not descended into; hidden fields are not checked.
 * The save harness (solvetus-OPS-fleetkit/tools/cms-harness) is the ground truth;
 * this check is its fast, build-time approximation.
 *
 * `yaml` is an optional peer dependency, resolved from the site (<root>/package.json).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, sep } from "node:path";

export const RULES = ["savable", "declared", "comments", "whitespace"];

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date);
const isEmpty = (v) => v == null || v === "" || (Array.isArray(v) && v.length === 0) || (isObj(v) && Object.keys(v).length === 0);
const EDGE = /^\s|\s$/;
const show = (s) => JSON.stringify(s.length > 40 ? s.slice(0, 18) + "…" + s.slice(-18) : s);
const FRONT = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/;
const OPAQUE = new Set(["code", "map", "keyvalue", "hidden"]);

function loadYaml(root) {
  for (const base of [join(root, "package.json"), import.meta.url]) {
    try {
      return createRequire(base)("yaml");
    } catch {}
  }
  throw new Error("fleet-kit cms-check: the 'yaml' package is not installed in the site (add it as a devDependency)");
}

function walkFiles(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walkFiles(p));
    else out.push(p);
  }
  return out.sort();
}

/** Resolve the content files of a collection into entries: [{ id, files: { locale: absPath }, fields }] */
function entriesOf(root, col, global) {
  const i18nCfg = col.i18n ? { ...global, ...(isObj(col.i18n) ? col.i18n : {}) } : null;
  const locales = i18nCfg?.locales?.length ? i18nCfg.locales : null;
  const def = i18nCfg?.default_locale || locales?.[0] || "default";
  const entries = [];
  if (Array.isArray(col.files)) {
    for (const f of col.files) {
      const fcfg = f.i18n === false ? null : i18nCfg;
      const files = {};
      if (fcfg && locales && /\{\{locale\}\}/.test(f.file)) {
        for (const l of locales) {
          const p = join(root, f.file.replace(/\{\{locale\}\}/g, l));
          if (existsSync(p)) files[l] = p;
        }
      } else {
        const p = join(root, f.file);
        const single = fcfg?.structure === "single_file" && locales;
        if (existsSync(p)) for (const l of single ? locales : [def]) files[l] = p;
      }
      entries.push({ id: `${col.name}/${f.name}`, files, fields: f.fields || col.fields || [], def, i18n: !!(fcfg && locales), format: f.format || col.format, single: fcfg?.structure === "single_file" && !/\{\{locale\}\}/.test(f.file) });
    }
    return entries;
  }
  if (!col.folder) return entries;
  const ext = `.${col.extension || "md"}`;
  const dir = join(root, col.folder);
  const all = walkFiles(dir).filter((p) => p.endsWith(ext));
  const structure = i18nCfg?.structure || "single_file";
  const groups = new Map();
  const put = (slug, locale, p) => {
    if (!groups.has(slug)) groups.set(slug, {});
    groups.get(slug)[locale] = p;
  };
  for (const p of all) {
    const rel = relative(dir, p).split(sep).join("/");
    const noExt = rel.slice(0, -ext.length);
    if (!locales) put(noExt, def, p);
    else if (structure === "multiple_folders") {
      const [l, ...rest] = noExt.split("/");
      if (locales.includes(l) && rest.length) put(rest.join("/"), l, p);
    } else if (structure === "multiple_files") {
      const m = noExt.match(/^(.*)\.([^./]+)$/);
      if (m && locales.includes(m[2])) put(m[1], m[2], p);
    } else put(noExt, def, p);
  }
  for (const [slug, files] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    entries.push({ id: `${col.name}/${slug}`, files, fields: col.fields || [], def, i18n: !!locales, format: col.format, single: false });
  }
  return entries;
}

/** Parse one content file. Returns { data, body, comments:[{line,text}], parseError } */
function parseContent(yaml, abs, format) {
  const text = readFileSync(abs, "utf8");
  const isJson = format === "json" || abs.endsWith(".json");
  const isToml = format === "toml" || abs.endsWith(".toml");
  if (isJson) {
    try { return { data: JSON.parse(text), comments: [] }; } catch (e) { return { parseError: String(e.message) }; }
  }
  if (isToml) return { data: {}, comments: [], skipped: true };
  let yamlText = text;
  let offsetLines = 0;
  let body;
  const fm = format === "yaml-frontmatter" || format === "frontmatter" || (!format && /\.md$/.test(abs));
  if (fm) {
    const m = text.match(FRONT);
    if (!m) return { data: {}, body: text, comments: [] };
    yamlText = m[1];
    body = m[2] ?? "";
    offsetLines = 1;
  }
  const doc = yaml.parseDocument(yamlText);
  if (doc.errors.length) return { parseError: doc.errors[0].message };
  const data = doc.toJS() ?? {};
  return { data, body, comments: commentsOf(yaml, yamlText, offsetLines) };
}

/**
 * Every `#` comment token in the YAML (from the CST, so lines are exact), classified:
 *   plain    the comment follows a plain (unquoted) scalar on the same line: ` #` cut the value short
 *   leading  part of the comment block that starts at the first line of the YAML (no blank line, no content before it)
 *   other    any other comment
 */
function commentsOf(yaml, src, offsetLines) {
  const found = [];
  const plainEnds = new Set();
  const visit = (n) => {
    if (Array.isArray(n)) return n.forEach(visit);
    if (!n || typeof n !== "object") return;
    if (n.type === "comment") found.push(n);
    if (n.type === "scalar" && Array.isArray(n.end)) {
      for (const t of n.end) {
        if (t.type === "newline") break;
        if (t.type === "comment") plainEnds.add(t.offset);
      }
    }
    for (const v of Object.values(n)) if (v && typeof v === "object") visit(v);
  };
  visit([...new yaml.Parser().parse(src)]);
  return found
    .sort((a, b) => a.offset - b.offset)
    .map((t) => ({
      line: src.slice(0, t.offset).split("\n").length + offsetLines,
      text: t.source.replace(/^#\s*/, "").trim().slice(0, 70),
      source: t.source.trim().slice(0, 70),
      kind: plainEnds.has(t.offset) ? "plain" : /^(?:#[^\n]*\n)*$/.test(src.slice(0, t.offset).replace(/\r\n/g, "\n")) ? "leading" : "other",
    }));
}

const PLAIN_HASH = "a ' #' ends a plain YAML value; quote it if it was text";
const commentMessage = (c) =>
  c.kind === "plain"
    ? `${PLAIN_HASH} (the value stops before "${c.source}")`
    : `comment "${c.text}" — Sveltia drops comments on save; move it to a config.yml hint or the repo docs`;

const requiredFor = (f, locale) => {
  const r = f.required ?? true;
  return Array.isArray(r) ? r.includes(locale) : !!r;
};
const inLocale = (f, locale, ctx) => !ctx.i18n || locale === ctx.def || f.i18n === true || f.i18n === "translate";

function checkField(f, v, ctx, path, out) {
  const widget = f.widget ?? "string";
  if (OPAQUE.has(widget)) return;
  const empty = isEmpty(v);
  if (empty) {
    if (requiredFor(f, ctx.locale)) out.push(["savable", path, "required but empty — Sveltia refuses to save the entry (make the field `required: false` if the page renders without it)"]);
    return;
  }
  if (widget === "object") {
    if (!isObj(v)) return out.push(["savable", path, "expected an object"]);
    walk(f.fields || [], v, ctx, path, out);
  } else if (widget === "list") {
    if (!Array.isArray(v)) return out.push(["savable", path, "expected a list"]);
    if (f.min != null && v.length < f.min) out.push(["savable", path, `has ${v.length} items, min is ${f.min}`]);
    if (f.max != null && v.length > f.max) out.push(["savable", path, `has ${v.length} items, max is ${f.max}`]);
    v.forEach((item, i) => {
      const p = `${path}[${i}]`;
      if (f.types) {
        const key = f.typeKey || "type";
        const t = f.types.find((x) => x.name === item?.[key]);
        if (!t) return out.push(["savable", p, `type "${item?.[key]}" is not declared`]);
        walk(t.fields || [], item, ctx, p, out, [key]);
      } else if (f.fields) {
        if (!isObj(item)) return out.push(["savable", p, "expected an object"]);
        walk(f.fields, item, ctx, p, out);
      } else if (f.field) checkField({ ...f.field, required: f.field.required ?? true }, item, ctx, p, out);
    });
  } else {
    if (typeof v === "string" && Array.isArray(f.pattern) && f.pattern[0]) {
      let re = null;
      try { re = new RegExp(f.pattern[0]); } catch {}
      if (re && !re.test(v)) out.push(["savable", path, `does not match the pattern ${f.pattern[0]}`]);
    }
    if (widget === "number") {
      if (typeof v !== "number") out.push(["savable", path, `expected a number, got ${typeof v}`]);
      else {
        if (f.min != null && v < f.min) out.push(["savable", path, `${v} is below min ${f.min}`]);
        if (f.max != null && v > f.max) out.push(["savable", path, `${v} is above max ${f.max}`]);
      }
    }
    if (widget === "select" && Array.isArray(f.options) && !f.multiple && (typeof v === "string" || typeof v === "number")) {
      const vals = f.options.map((o) => (isObj(o) ? o.value : o));
      if (!vals.includes(v)) out.push(["savable", path, `${show(String(v))} is not one of the options (${vals.join(", ")})`]);
    }
  }
}

function walk(fields, data, ctx, path, out, extraKnown = []) {
  const known = new Set(extraKnown);
  for (const f of fields) {
    known.add(f.name);
    if (!inLocale(f, ctx.locale, ctx)) continue;
    checkField(f, data?.[f.name], ctx, path ? `${path}.${f.name}` : f.name, out);
  }
  if (isObj(data)) {
    for (const k of Object.keys(data)) {
      if (!known.has(k)) out.push(["declared", path ? `${path}.${k}` : k, "key is not declared in config.yml — Sveltia drops it on save"]);
    }
  }
}

function edgeStrings(v, path, out) {
  if (typeof v === "string") {
    if (EDGE.test(v)) out.push(["whitespace", path, `string has whitespace at its edge, ${show(v)} — Sveltia trims it on save; move the space into the template`]);
  } else if (Array.isArray(v)) v.forEach((x, i) => edgeStrings(x, `${path}[${i}]`, out));
  else if (isObj(v)) for (const [k, x] of Object.entries(v)) edgeStrings(x, path ? `${path}.${k}` : k, out);
}

/**
 * @param {{ root?: string, config?: string, rules?: string[], yaml?: any, normalise?: boolean }} [opts]
 *   normalise: the gate before a normalisation pass (a save of every entry). Runs the `comments` rule
 *   only and leaves out the leading block at line 1 (a save drops it, which is the point of the pass);
 *   any other comment would be dropped or would cut a value short, so the pass must not start.
 * @returns {string[]} problems, one line each: `<file> [rule] <path>: <message>`
 */
export function cmsCheckProblems({ root = ".", config = "public/admin/config.yml", rules = RULES, yaml, normalise = false } = {}) {
  if (normalise) rules = ["comments"];
  const problems = [];
  const cfgPath = join(root, config);
  if (!existsSync(cfgPath)) return [`cms-check: ${config} not found in ${root}`];
  yaml ??= loadYaml(root);
  const cfg = yaml.parse(readFileSync(cfgPath, "utf8")) || {};
  const on = new Set(rules);
  const global = cfg.i18n || {};
  let entryCount = 0;
  for (const col of cfg.collections || []) {
    for (const entry of entriesOf(root, col, global)) {
      entryCount++;
      const locales = Object.keys(entry.files);
      if (!locales.length) {
        if (on.has("savable")) problems.push(`${entry.id} [savable] no content file found for this entry`);
        continue;
      }
      for (const [locale, abs] of Object.entries(entry.files)) {
        const rel = relative(root, abs).split(sep).join("/");
        const res = parseContent(yaml, abs, entry.format);
        if (res.parseError) { problems.push(`${rel} [savable] cannot be parsed: ${res.parseError}`); continue; }
        if (res.skipped) continue;
        const out = [];
        const data = { ...res.data };
        if (res.body !== undefined && res.body.trim()) data.body = res.body;
        const ctx = { locale, def: entry.def, i18n: entry.i18n };
        const fieldsData = entry.single ? data[locale] ?? {} : data;
        if (entry.single && !(locale in data)) continue;
        walk(entry.fields, fieldsData, ctx, "", out);
        if (on.has("whitespace")) {
          const noBody = { ...res.data };
          edgeStrings(noBody, "", out);
        }
        if (on.has("comments")) for (const c of res.comments) if (!normalise || c.kind !== "leading") out.push(["comments", `line ${c.line}`, commentMessage(c)]);
        for (const [rule, path, msg] of out) if (on.has(rule)) problems.push(`${rel} [${rule}] ${path}: ${msg}`);
      }
    }
  }
  if (!entryCount) problems.push(`cms-check: no entries found from ${config}`);
  return [...new Set(problems)];
}

/** Same check, returns a one-line summary of what was covered (for the CLI's success line). */
export function cmsCheckSummary({ root = ".", config = "public/admin/config.yml", yaml } = {}) {
  yaml ??= loadYaml(root);
  const cfg = yaml.parse(readFileSync(join(root, config), "utf8")) || {};
  let n = 0, f = 0;
  for (const col of cfg.collections || []) for (const e of entriesOf(root, col, cfg.i18n || {})) { n++; f += Object.keys(e.files).length; }
  return `${n} entries, ${f} files`;
}

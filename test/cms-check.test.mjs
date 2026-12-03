import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { cmsCheckProblems } from "../src/cms-check.mjs";

const CONFIG = `
i18n: { structure: multiple_folders, locales: [en, pt], default_locale: en }
collections:
  - name: blog
    folder: src/content/blog
    extension: md
    format: yaml-frontmatter
    i18n: true
    fields:
      - { name: title, widget: string, i18n: true }
      - { name: slugnum, widget: number, i18n: duplicate, min: 1, max: 9 }
      - { name: lede, widget: text, i18n: true, required: false }
      - { name: kind, widget: select, i18n: duplicate, options: [a, b] }
      - { name: code, widget: string, i18n: duplicate, pattern: ["^[A-Z]{2}$", "two capitals"] }
      - { name: body, widget: markdown, i18n: true }
  - name: pages
    i18n: true
    files:
      - name: home
        file: src/content/home/index.{{locale}}.yaml
        i18n: true
        fields:
          - { name: heading, widget: string, i18n: true }
          - name: cta
            widget: object
            i18n: true
            required: false
            fields:
              - { name: label, widget: string, i18n: true }
              - { name: href, widget: string, i18n: duplicate }
          - name: items
            widget: list
            i18n: true
            min: 1
            max: 2
            fields:
              - { name: name, widget: string, i18n: true }
              - { name: note, widget: string, i18n: true, required: false }
          - { name: tags, widget: list, i18n: true, required: false, field: { name: tag, widget: string } }
  - name: settings
    files:
      - name: site
        file: src/content/site.json
        format: json
        fields:
          - { name: name, widget: string }
`;

const GOOD = {
  "public/admin/config.yml": CONFIG,
  "src/content/blog/en/a.md": `---\ntitle: Hello\nslugnum: 1\nkind: a\ncode: AB\n---\nBody\n`,
  "src/content/blog/pt/a.md": `---\ntitle: Olá\nslugnum: 1\nkind: a\ncode: AB\n---\nCorpo\n`,
  "src/content/home/index.en.yaml": `heading: Hi\ncta:\n  label: Go\n  href: /x\nitems:\n  - name: One\ntags:\n  - x\n`,
  "src/content/home/index.pt.yaml": `heading: Oi\ncta:\n  label: Ir\n  href: /x\nitems:\n  - name: Um\n`,
  "src/content/site.json": `{"name":"Site"}`,
};

function site(mutate = () => {}) {
  const root = mkdtempSync(join(tmpdir(), "fleet-kit-cms-"));
  const files = { ...GOOD };
  mutate(files);
  for (const [rel, text] of Object.entries(files)) {
    if (text === null) continue;
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text);
  }
  return root;
}
const run = (mutate, rules) => cmsCheckProblems({ root: site(mutate), rules });
const has = (problems, ...parts) => problems.some((p) => parts.every((x) => p.includes(x)));

test("a clean site passes all four rules", () => {
  assert.deepEqual(run(), []);
});

test("a missing config reports instead of throwing", () => {
  assert.ok(has(run((f) => { f["public/admin/config.yml"] = null; }), "not found"));
});

// ---- savable ------------------------------------------------------------------
test("planted savable: a required string that is empty or absent, in a folder collection (multiple_folders)", () => {
  assert.ok(has(run((f) => { f["src/content/blog/en/a.md"] = `---\ntitle: ""\nslugnum: 1\nkind: a\ncode: AB\n---\nBody\n`; }), "blog/en/a.md", "[savable]", "title"));
  assert.ok(has(run((f) => { f["src/content/blog/pt/a.md"] = `---\nslugnum: 1\nkind: a\ncode: AB\n---\nCorpo\n`; }), "blog/pt/a.md", "title"));
});

test("planted savable: a required list that is empty, in a files collection (multiple_files via {{locale}})", () => {
  assert.ok(has(run((f) => { f["src/content/home/index.pt.yaml"] = `heading: Oi\nitems: []\n`; }), "index.pt.yaml", "[savable]", "items"));
});

test("planted savable: a required markdown body that is empty", () => {
  assert.ok(has(run((f) => { f["src/content/blog/en/a.md"] = `---\ntitle: x\nslugnum: 1\nkind: a\ncode: AB\n---\n`; }), "body"));
});

test("planted savable: a required field inside an object or a list item, and an optional object that is empty is skipped", () => {
  assert.ok(has(run((f) => { f["src/content/home/index.en.yaml"] = `heading: Hi\ncta:\n  label: ""\n  href: /x\nitems:\n  - name: One\n`; }), "cta.label"));
  assert.ok(has(run((f) => { f["src/content/home/index.en.yaml"] = `heading: Hi\nitems:\n  - name: ""\n`; }), "items[0].name"));
  assert.deepEqual(run((f) => { f["src/content/home/index.en.yaml"] = `heading: Hi\ncta: {}\nitems:\n  - name: One\n`; }), []);
});

test("savable: required:false makes an empty field pass; a duplicate field is checked in the default locale only", () => {
  assert.deepEqual(run((f) => { f["src/content/blog/en/a.md"] = `---\ntitle: x\nslugnum: 1\nkind: a\ncode: AB\nlede: ""\n---\nBody\n`; }), []);
  assert.deepEqual(run((f) => { f["src/content/blog/pt/a.md"] = `---\ntitle: Olá\n---\nCorpo\n`; }), []);
  assert.ok(has(run((f) => { f["src/content/blog/en/a.md"] = `---\ntitle: x\nkind: a\ncode: AB\n---\nBody\n`; }), "slugnum"));
});

test("planted savable: list min and max, number min and max, a pattern, a select option", () => {
  assert.ok(has(run((f) => { f["src/content/home/index.en.yaml"] = `heading: Hi\nitems:\n  - name: a\n  - name: b\n  - name: c\n`; }), "has 3 items, max is 2"));
  assert.ok(has(run((f) => { f["src/content/blog/en/a.md"] = `---\ntitle: x\nslugnum: 12\nkind: a\ncode: AB\n---\nB\n`; }), "above max 9"));
  assert.ok(has(run((f) => { f["src/content/blog/en/a.md"] = `---\ntitle: x\nslugnum: 0\nkind: a\ncode: AB\n---\nB\n`; }), "below min 1"));
  assert.ok(has(run((f) => { f["src/content/blog/en/a.md"] = `---\ntitle: x\nslugnum: 1\nkind: a\ncode: abc\n---\nB\n`; }), "pattern"));
  assert.ok(has(run((f) => { f["src/content/blog/en/a.md"] = `---\ntitle: x\nslugnum: 1\nkind: z\ncode: AB\n---\nB\n`; }), "not one of the options"));
});

test("savable: a JSON single-file entry is checked too", () => {
  assert.ok(has(run((f) => { f["src/content/site.json"] = `{"name":""}`; }), "site.json", "name"));
});

// ---- declared -----------------------------------------------------------------
test("planted declared: an undeclared key at the top, in an object, and in a list item; an undeclared markdown body", () => {
  assert.ok(has(run((f) => { f["src/content/home/index.en.yaml"] += `extra: 1\n`; }), "[declared]", "extra"));
  assert.ok(has(run((f) => { f["src/content/home/index.en.yaml"] = f["src/content/home/index.en.yaml"].replace("href: /x", "href: /x\n  surprise: y"); }), "cta.surprise"));
  assert.ok(has(run((f) => { f["src/content/home/index.en.yaml"] = f["src/content/home/index.en.yaml"].replace("- name: One", "- name: One\n    b: bold"); }), "items[0].b"));
  assert.ok(has(run((f) => { f["public/admin/config.yml"] = f["public/admin/config.yml"].replace("      - { name: body, widget: markdown, i18n: true }\n", ""); }), "[declared]", "body"));
});

// ---- comments -----------------------------------------------------------------
test("planted comments: a leading block, a line inside a list, a trailing comment, a comment in front matter", () => {
  assert.ok(has(run((f) => { f["src/content/home/index.en.yaml"] = `# keep this\n` + f["src/content/home/index.en.yaml"]; }), "[comments]", "keep this"));
  assert.ok(has(run((f) => { f["src/content/home/index.en.yaml"] = f["src/content/home/index.en.yaml"].replace("- name: One", "# note\n  - name: One"); }), "[comments]"));
  assert.ok(has(run((f) => { f["src/content/home/index.en.yaml"] = f["src/content/home/index.en.yaml"].replace("heading: Hi", "heading: Hi # trailing"); }), "[comments]"));
  assert.ok(has(run((f) => { f["src/content/blog/en/a.md"] = f["src/content/blog/en/a.md"].replace("title: Hello", "# fm note\ntitle: Hello"); }), "blog/en/a.md", "[comments]", "line 2"));
});

test("a # inside a quoted string or a markdown body is not a comment", () => {
  assert.deepEqual(run((f) => {
    f["src/content/home/index.en.yaml"] = f["src/content/home/index.en.yaml"].replace("heading: Hi", `heading: "Hi # there"`);
    f["src/content/blog/en/a.md"] = f["src/content/blog/en/a.md"].replace("Body", "# Heading in the body");
  }), []);
});

// ---- whitespace ---------------------------------------------------------------
test("planted whitespace: a trailing space, a leading space, NBSP and U+202F at an edge, inside a list and in front matter", () => {
  assert.ok(has(run((f) => { f["src/content/home/index.en.yaml"] = f["src/content/home/index.en.yaml"].replace("heading: Hi", `heading: "Hi "`); }), "[whitespace]", "heading"));
  assert.ok(has(run((f) => { f["src/content/home/index.en.yaml"] = f["src/content/home/index.en.yaml"].replace("- name: One", `- name: " One"`); }), "items[0].name"));
  assert.ok(has(run((f) => { f["src/content/home/index.en.yaml"] = f["src/content/home/index.en.yaml"].replace("heading: Hi", `heading: "Hi "`); }), "[whitespace]"));
  assert.ok(has(run((f) => { f["src/content/home/index.en.yaml"] = f["src/content/home/index.en.yaml"].replace("heading: Hi", `heading: " Hi"`); }), "[whitespace]"));
  assert.ok(has(run((f) => { f["src/content/blog/en/a.md"] = f["src/content/blog/en/a.md"].replace("title: Hello", `title: "Hello "`); }), "blog/en/a.md", "[whitespace]", "title"));
});

test("whitespace inside a string and a markdown body's own newlines are fine", () => {
  assert.deepEqual(run((f) => { f["src/content/blog/en/a.md"] = f["src/content/blog/en/a.md"].replace("Body\n", "Body\n\nmore\n\n"); }), []);
});

// ---- rule selection -----------------------------------------------------------
test("--rules limits which rules report", () => {
  const mutate = (f) => { f["src/content/home/index.en.yaml"] = `# c\n` + f["src/content/home/index.en.yaml"] + `extra: 1\n`; };
  assert.ok(has(run(mutate), "[comments]") && has(run(mutate), "[declared]"));
  const only = run(mutate, ["declared"]);
  assert.ok(has(only, "[declared]") && !has(only, "[comments]"));
});

// ---- other i18n structures ----------------------------------------------------
test("multiple_files folder collections and single_file entries are resolved", () => {
  const yaml = `
i18n: { structure: multiple_files, locales: [fr], default_locale: fr }
collections:
  - name: offers
    folder: src/content/offers
    extension: md
    format: yaml-frontmatter
    i18n: true
    fields:
      - { name: title, widget: string, i18n: true }
      - { name: body, widget: markdown, i18n: true }
`;
  const base = (mutate) => run((f) => { f["public/admin/config.yml"] = yaml; for (const k of Object.keys(f)) if (k.startsWith("src/")) f[k] = null; f["src/content/offers/one.fr.md"] = `---\ntitle: Un\n---\nTexte\n`; mutate?.(f); });
  assert.deepEqual(base(), []);
  assert.ok(has(base((f) => { f["src/content/offers/one.fr.md"] = `---\ntitle: ""\n---\nTexte\n`; }), "one.fr.md", "title"));
  const single = `
i18n: { structure: single_file, locales: [en, pt], default_locale: en }
collections:
  - name: s
    i18n: true
    files:
      - { name: x, file: src/content/x.yaml, i18n: true, fields: [ { name: t, widget: string, i18n: true } ] }
`;
  const one = (text) => run((f) => { f["public/admin/config.yml"] = single; for (const k of Object.keys(f)) if (k.startsWith("src/")) f[k] = null; f["src/content/x.yaml"] = text; });
  assert.deepEqual(one(`en: { t: a }\npt: { t: b }\n`), []);
  assert.ok(has(one(`en: { t: a }\npt: { t: "" }\n`), "x.yaml", "t"));
});

#!/usr/bin/env node
/**
 * fleet-kit-cms-check: is every Sveltia entry savable, and can a save change content?
 *
 *   fleet-kit-cms-check [--root .] [--config public/admin/config.yml]
 *                       [--rules savable,declared,comments,whitespace] [--normalise]
 *
 * --normalise: the gate before a normalisation pass (save every entry once). Refuses (exit 1) while any
 * `#` comment is not part of the leading block at line 1 of its file, and prints each file and line.
 *
 * Exit 1 on any problem. Needs the `yaml` package in the site.
 */
import { RULES, cmsCheckProblems, cmsCheckSummary } from "../src/cms-check.mjs";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const root = opt("root", ".");
const config = opt("config", "public/admin/config.yml");
const rules = opt("rules") ? opt("rules").split(",").map((s) => s.trim()).filter(Boolean) : RULES;
const bad = rules.filter((r) => !RULES.includes(r));
if (bad.length) {
  console.error(`fleet-kit-cms-check: unknown rule ${bad.join(", ")} (known: ${RULES.join(", ")})`);
  process.exit(2);
}
const normalise = args.includes("--normalise");
let problems;
try {
  problems = cmsCheckProblems({ root, config, rules, normalise });
} catch (e) {
  console.error(String(e.message || e));
  process.exit(2);
}
if (normalise) {
  if (problems.length) {
    console.error(problems.join("\n"));
    console.error(`✖ fleet-kit-cms-check --normalise: ${problems.length} comment(s) a save would drop that are not the leading block at line 1; normalisation refused (quote the value, or move the comment to a config.yml hint or the repo docs)`);
    process.exit(1);
  }
  const leading = cmsCheckProblems({ root, config, rules: ["comments"] }).length;
  console.log(`✓ fleet-kit-cms-check --normalise: normalisation may start (${cmsCheckSummary({ root, config })}; ${leading} leading comment line(s) will be dropped by the save)`);
  process.exit(0);
}
if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`✖ fleet-kit-cms-check: ${problems.length} problem(s)`);
  process.exit(1);
}
console.log(`✓ CMS check (${cmsCheckSummary({ root, config })}; ${rules.join(", ")})`);

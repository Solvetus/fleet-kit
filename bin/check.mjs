#!/usr/bin/env node
/**
 * fleet-kit-check: the Turnstile gates for build chains that are not Astro.
 *
 *   fleet-kit-check --form-pages /en,/pt [--dist dist] [--headers public/_headers]
 *                   [--env .env] [--form-id contact-form] [--exclude admin] [--self-test]
 *
 * Exit 1 on any problem. `--self-test` runs only the guard self-test (no dist needed).
 * A dist/ build with a Cloudflare TEST site key fails unless ALLOW_TEST_TURNSTILE=1.
 */
import { contactGuardProblems, turnstileDistProblems } from "../src/gates.mjs";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};

const fail = (problems) => {
  console.error(problems.join("\n"));
  process.exit(1);
};

if (args.includes("--self-test")) {
  const p = await contactGuardProblems();
  if (p.length) fail(p);
  console.log("✓ contact-guard self-test");
} else {
  const formPages = (opt("form-pages", "") || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!formPages.length) fail(["fleet-kit-check: --form-pages is required, e.g. --form-pages /en,/pt"]);
  const excludeRe = opt("exclude") ? new RegExp(opt("exclude")) : null;
  const p = await turnstileDistProblems({
    formPages,
    dist: opt("dist", "dist"),
    headers: opt("headers", "public/_headers"),
    env: opt("env", ".env"),
    formId: opt("form-id", "contact-form"),
    exclude: excludeRe ? (rel) => excludeRe.test(rel) : undefined,
  });
  if (p.length) fail(p);
  console.log(`✓ Turnstile gates (${formPages.join(", ")})`);
}

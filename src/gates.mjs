/**
 * @solvetus/fleet-kit/gates: the build gates for the contact-form spam check.
 * Every function returns an array of problem strings (empty = pass); the
 * Astro integration and bin/check.mjs throw / exit 1 on any. Each has a
 * planted-failure test in test/.
 *
 *   contactGuardProblems()      self-test of contact-guard.mjs with a mocked fetch
 *   cspScopeProblems()          Turnstile's CSP widening only on the form pages, nothing else loosened
 *   formOnlyProblems()          host absent from markup and from every non-form page's JS; lazy only
 *   sitekeyProblems()           form pages carry a non-empty site key; a Cloudflare TEST key fails
 *   envPublicOnlyProblems()     the committed .env holds PUBLIC_* keys only (+ required ones)
 *   turnstileDistProblems()     all of the above over a built dist
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import * as realGuard from "./contact-guard.mjs";

export const TURNSTILE_HOST = "challenges.cloudflare.com";
const TEST_KEY = /^[123]x0{20}[A-Z]{2}$/;
const withoutComments = (s) => s.replace(/<!--[\s\S]*?-->/g, "");
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const REAL = "0x4AAAAAAAreal_secret_placeholder_000000";
const TEST_PASS = "1x0000000000000000000000000000000AA";
const ok = (extra = {}) => ({ success: true, hostname: "solvetus.com", action: "contact", "error-codes": [], ...extra });
const reply = (body, status = 200) => async () => new Response(JSON.stringify(body), { status });

/**
 * Self-test of the guard. `guard` is injectable so the test suite can plant a
 * broken implementation and prove this catches it.
 */
export async function contactGuardProblems(guard = realGuard) {
  const problems = [];
  const expect = (name, got, want) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`contact-guard: "${name}" expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  };
  const base = { token: "tok", secret: REAL, remoteip: "203.0.113.9", requestHost: "solvetus.com" };
  const v = async (over, fetchImpl) => {
    const r = await guard.verifyTurnstile({ ...base, ...over, fetchImpl });
    return { ok: r.ok, reason: r.reason };
  };

  // Honeypot and timing
  expect("honeypot filled", guard.checkHoneypot({ botcheck: "on" }), "honeypot");
  expect("honeypot empty", guard.checkHoneypot({ botcheck: "" }), null);
  expect("honeypot absent", guard.checkHoneypot({}), null);
  expect("honeypot non-string ignored", guard.checkHoneypot({ botcheck: true }), null);
  expect("too fast (500 ms)", guard.checkTiming({ elapsed: 500 }), "too_fast");
  expect("too fast (2999 ms)", guard.checkTiming({ elapsed: 2999 }), "too_fast");
  expect("slow enough (3000 ms)", guard.checkTiming({ elapsed: 3000 }), null);
  expect("elapsed absent (no-JS post) not judged", guard.checkTiming({}), null);
  expect("elapsed NaN not judged", guard.checkTiming({ elapsed: NaN }), null);
  expect("elapsed string not judged", guard.checkTiming({ elapsed: "1" }), null);

  // Turnstile
  expect("valid token", await v({}, reply(ok())), { ok: true, reason: undefined });
  expect("siteverify says fail", await v({}, reply({ success: false, "error-codes": ["invalid-input-response"] })), { ok: false, reason: "rejected" });
  expect("wrong hostname", await v({}, reply(ok({ hostname: "evil.example" }))), { ok: false, reason: "hostname" });
  expect("wrong action", await v({}, reply(ok({ action: "login" }))), { ok: false, reason: "action" });
  expect("missing action", await v({}, reply(ok({ action: undefined }))), { ok: false, reason: "action" });
  expect("missing token", await v({ token: "" }, reply(ok())), { ok: false, reason: "missing_token" });
  expect("non-string token", await v({ token: 42 }, reply(ok())), { ok: false, reason: "missing_token" });
  expect("token over 2048", await v({ token: "x".repeat(2049) }, reply(ok())), { ok: false, reason: "token_too_long" });
  expect("no secret", await v({ secret: "" }, reply(ok())), { ok: false, reason: "no_secret" });
  expect("network error fails closed", await v({}, async () => { throw new Error("down"); }), { ok: false, reason: "unavailable" });
  expect("non-JSON body fails closed", await v({}, async () => new Response("<html>", { status: 200 })), { ok: false, reason: "unavailable" });

  // Test secret: local only, example.com, no action check
  const testReply = reply({ success: true, hostname: "example.com", "error-codes": [] });
  expect("test secret on production host", await v({ secret: TEST_PASS }, testReply), { ok: false, reason: "test_secret_in_production" });
  expect("test secret on localhost", await v({ secret: TEST_PASS, requestHost: "localhost" }, testReply), { ok: true, reason: undefined });
  expect("test secret on 127.0.0.1", await v({ secret: TEST_PASS, requestHost: "127.0.0.1" }, testReply), { ok: true, reason: undefined });
  expect("test secret, wrong hostname back", await v({ secret: TEST_PASS, requestHost: "localhost" }, reply({ success: true, hostname: "localhost" })), { ok: false, reason: "hostname" });

  // Retry: same idempotency key, then pass; 5xx and internal-error are retried, a plain rejection is not
  let calls = 0;
  const keys = new Set();
  const flaky = async (_u, init) => {
    calls++;
    keys.add(JSON.parse(init.body).idempotency_key);
    if (calls === 1) return new Response("", { status: 502 });
    if (calls === 2) return new Response(JSON.stringify({ success: false, "error-codes": ["internal-error"] }), { status: 200 });
    return new Response(JSON.stringify(ok()), { status: 200 });
  };
  expect("retry then pass", await v({}, flaky), { ok: true, reason: undefined });
  expect("retry used 3 calls, one idempotency key", [calls, keys.size], [3, 1]);

  let rejCalls = 0;
  await v({}, async () => { rejCalls++; return new Response(JSON.stringify({ success: false, "error-codes": ["timeout-or-duplicate"] })); });
  expect("a rejection is not retried", rejCalls, 1);

  // The request body carries what the docs require
  let sent = { url: undefined, body: {} };
  await v({}, async (url, init) => { sent = { url, body: JSON.parse(init.body) }; return new Response(JSON.stringify(ok())); });
  expect("siteverify url", sent.url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
  expect("body fields", Object.keys(sent.body).sort(), ["idempotency_key", "remoteip", "response", "secret"]);
  expect("remoteip forwarded", sent.body.remoteip, "203.0.113.9");
  await v({ remoteip: "" }, async (url, init) => { sent = { body: JSON.parse(init.body) }; return new Response(JSON.stringify(ok())); });
  expect("remoteip omitted when unknown", "remoteip" in sent.body, false);

  return problems;
}

const parseCsp = (s) =>
  new Map(
    s
      .split(";")
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const [name, ...tokens] = d.split(/\s+/);
        return [name.toLowerCase(), new Set(tokens)];
      }),
  );
const sameSets = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

/** The sitewide policy is the first Content-Security-Policy line of the headers file. */
const sitewideCsp = (headers) =>
  (headers.match(/^\s*Content-Security-Policy:.*$/m)?.[0] ?? "").replace(/^\s*Content-Security-Policy:\s*/, "");

const walk = (dir, out = []) => {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
};

/** "/en" -> en.html and en/index.html; "/" -> index.html */
const routeFiles = (route) => {
  const r = route.replace(/^\/+|\/+$/g, "");
  return r ? [`${r}.html`, `${r}/index.html`] : ["index.html"];
};

/**
 * CSP scope. Each form page's block detaches the sitewide policy
 * (`! Content-Security-Policy`) and restates it with exactly two changes:
 * the Turnstile host in script-src and in frame-src. Nothing else loosened;
 * the sitewide policy never names the host; connect-src never names Cloudflare
 * (it is needed only for pre-clearance, which the kit keeps off).
 */
export function cspScopeProblems({ headers, formPages, host = TURNSTILE_HOST, sitewideFrameSrcNone = true }) {
  const problems = [];
  const sitewide = sitewideCsp(headers);
  const base = parseCsp(sitewide);
  const want = new Map([...base].map(([n, t]) => [n, new Set(t)]));
  const add = (name, fallback) => {
    const t = new Set(want.get(name) ?? fallback ?? []);
    t.delete("'none'");
    t.add(`https://${host}`);
    want.set(name, t);
  };
  add("script-src", base.get("default-src"));
  add("frame-src");

  for (const route of formPages) {
    const block = headers.match(new RegExp(`^${escapeRe(route)}\\n((?:[ \\t]+.*\\n?)+)`, "m"))?.[1];
    if (!block) {
      problems.push(`TURNSTILE: public/_headers has no ${route} block (the form's CSP)`);
      continue;
    }
    if (!/^\s*! Content-Security-Policy\s*$/m.test(block)) problems.push(`TURNSTILE: the ${route} block must detach the sitewide CSP first (\`! Content-Security-Policy\`)`);
    const got = block.match(/^\s*Content-Security-Policy:\s*(.*)$/m)?.[1];
    const gotMap = got === undefined ? null : parseCsp(got);
    const equal = gotMap && gotMap.size === want.size && [...want].every(([n, t]) => gotMap.has(n) && sameSets(t, gotMap.get(n)));
    if (!equal) problems.push(`TURNSTILE: the ${route} CSP must equal the sitewide policy except frame-src and script-src gaining https://${host} — nothing else loosened`);
  }
  if ((sitewideFrameSrcNone && !/frame-src 'none'/.test(sitewide)) || sitewide.includes(host)) {
    problems.push(`TURNSTILE: the sitewide CSP must keep frame-src 'none' and never name ${host}`);
  }
  if (/connect-src[^;]*cloudflare/.test(headers.replace(/^#.*$/gm, ""))) problems.push("TURNSTILE: connect-src must stay 'self' (it is needed only for pre-clearance, which is off)");
  return problems;
}

/**
 * Lazy and form-pages-only. A JS file that names the host is "flagged"; if the
 * build ever moved the string into a shared chunk, the form pages would stop
 * loading a flagged file and the per-page check below fails loudly, so no
 * import-graph walk is needed.
 * @param {{rel: string, file: string, src: string}[]} pages  public HTML pages (rel to dist, forward slashes)
 */
export function formOnlyProblems({ dist, pages, jsFiles, formPages, host = TURNSTILE_HOST }) {
  const problems = [];
  const formRel = new Set(formPages.flatMap(routeFiles));
  const flagged = new Set(jsFiles.filter((f) => readFileSync(f, "utf8").includes(host)));
  const loading = [];
  for (const { rel, src } of pages) {
    for (const m of src.matchAll(/<(?:script|iframe|link)\b[^>]*>/gi)) {
      if (m[0].includes(host)) problems.push(`TURNSTILE: ${rel} references ${host} in the HTML — it must be injected lazily by script, never in markup`);
    }
    for (const m of src.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)) {
      if (!/ld\+json/i.test(m[0]) && m[1].includes(host)) problems.push(`TURNSTILE: an inline script in ${rel} names ${host} — only the contact-form bundle may`);
    }
    const loads = [...src.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].some((m) => m[1].startsWith("/") && flagged.has(join(dist, m[1])));
    if (loads) loading.push(rel);
  }
  for (const rel of loading) {
    if (!formRel.has(rel)) problems.push(`TURNSTILE: ${rel} loads JS that names ${host} — the spam check belongs on the form pages only`);
  }
  for (const route of formPages) {
    const files = routeFiles(route);
    if (files.some((f) => existsSync(join(dist, f))) && !files.some((f) => loading.includes(f))) {
      problems.push(`TURNSTILE: ${files[0]} does not load the contact-form script that lazily injects Turnstile`);
    }
  }
  return problems;
}

/** Form pages carry the public site key; no other page has the form; a Cloudflare TEST key is a dev-only build. */
export function sitekeyProblems({ pages, formPages, formId = "contact-form", allowTestKey = false }) {
  const problems = [];
  const formRel = new Set(formPages.flatMap(routeFiles));
  for (const { rel, src } of pages) {
    const hasForm = new RegExp(`\\bid="${escapeRe(formId)}"`).test(src);
    if (hasForm !== formRel.has(rel)) problems.push(hasForm ? `TURNSTILE: ${rel} renders the contact form but is not a form page` : `TURNSTILE: ${rel} has no contact form`);
    if (!hasForm) continue;
    const key = src.match(new RegExp(`<form\\b[^>]*\\bid="${escapeRe(formId)}"[^>]*>`))?.[0].match(/\bdata-sitekey="([^"]*)"/)?.[1] ?? "";
    if (!key) problems.push(`TURNSTILE: ${rel} has an empty data-sitekey (PUBLIC_TURNSTILE_SITEKEY in the committed .env)`);
    else if (TEST_KEY.test(key) && !allowTestKey) problems.push(`TURNSTILE: ${rel} carries a Cloudflare TEST site key — a production build needs the real one (ALLOW_TEST_TURNSTILE=1 only for the local e2e build)`);
  }
  return problems;
}

/** The committed .env is public config only; the named keys must exist. */
export function envPublicOnlyProblems({ path = ".env", required = ["PUBLIC_TURNSTILE_SITEKEY"] } = {}) {
  const problems = [];
  if (!existsSync(path)) return [`TURNSTILE: ${path} is missing (PUBLIC_TURNSTILE_SITEKEY lives in the committed .env)`];
  const names = readFileSync(path, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => l.replace(/=.*/, ""));
  const bad = names.filter((n) => !n.startsWith("PUBLIC_"));
  if (bad.length) problems.push(`ENV: ${path} holds non-PUBLIC_ key(s): ${bad.join(", ")} — secrets belong in .env.local / wrangler secrets`);
  for (const r of required) if (!names.includes(r)) problems.push(`TURNSTILE: ${path} does not define ${r}`);
  return problems;
}

/**
 * Everything over a built dist.
 * @param {object} o
 * @param {string[]} o.formPages                routes that hold the form, e.g. ["/en", "/pt"]
 * @param {string} [o.dist]                     default "dist"
 * @param {string} [o.headers]                  headers file, default "public/_headers"
 * @param {string} [o.env]                      committed env file, default ".env"
 * @param {string} [o.formId]                   default "contact-form"
 * @param {(rel: string) => boolean} [o.exclude] pages to skip (e.g. a CMS admin page with its own CSP)
 * @param {boolean} [o.allowTestKey]            default: ALLOW_TEST_TURNSTILE=1
 * @param {boolean} [o.selfTest]                also run contactGuardProblems (default true)
 */
export async function turnstileDistProblems({
  formPages,
  dist = "dist",
  headers = "public/_headers",
  env = ".env",
  formId = "contact-form",
  exclude = () => false,
  allowTestKey = process.env.ALLOW_TEST_TURNSTILE === "1",
  selfTest = true,
}) {
  const files = walk(dist);
  const jsFiles = files.filter((f) => f.endsWith(".js"));
  const pages = files
    .filter((f) => f.endsWith(".html"))
    .map((file) => ({ file, rel: relative(dist, file).split(sep).join("/") }))
    .filter(({ rel }) => !exclude(rel))
    .map((p) => ({ ...p, src: withoutComments(readFileSync(p.file, "utf8")) }));
  return [
    ...cspScopeProblems({ headers: readFileSync(headers, "utf8"), formPages }),
    ...formOnlyProblems({ dist, pages, jsFiles, formPages }),
    ...sitekeyProblems({ pages, formPages, formId, allowTestKey }),
    ...envPublicOnlyProblems({ path: env }),
    ...(selfTest ? await contactGuardProblems() : []),
  ];
}

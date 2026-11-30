import { test } from "node:test";
import assert from "node:assert/strict";
import { turnstileDistProblems } from "../src/gates.mjs";
import { makeSite, headersFor, formHtml, HOST, HOME } from "./helpers.mjs";

const run = async (mutate, extra) => {
  const s = makeSite(mutate);
  return turnstileDistProblems(s.opts(extra));
};
const has = (problems, text) => problems.some((p) => p.includes(text));

test("a clean site passes every gate", async () => {
  assert.deepEqual(await run(), []);
});

test("the guard self-test is part of the aggregate", async () => {
  const s = makeSite();
  assert.deepEqual(await turnstileDistProblems(s.opts({ selfTest: true })), []);
});

test("planted: a Cloudflare TEST site key fails, unless explicitly allowed", async () => {
  const mutate = (f) => { f["dist/en.html"] = formHtml("1x00000000000000000000AA"); };
  assert.ok(has(await run(mutate), "TEST site key"));
  assert.deepEqual(await run(mutate, { allowTestKey: true }), []);
});

test("planted: an empty site key fails", async () => {
  assert.ok(has(await run((f) => { f["dist/pt.html"] = formHtml(""); }), "empty data-sitekey"));
});

test("planted: the host in a non-form page's JS fails", async () => {
  const p = await run((f) => { f["dist/assets/app.js"] = `fetch("https://${HOST}/turnstile/v0/api.js")`; });
  assert.ok(has(p, "blog.html loads JS that names"));
});

test("planted: a <script src> to the host in markup fails", async () => {
  const p = await run((f) => { f["dist/blog.html"] = `<html><script src="https://${HOST}/turnstile/v0/api.js"></script></html>`; });
  assert.ok(has(p, "in the HTML"));
});

test("planted: an inline script naming the host fails", async () => {
  const p = await run((f) => { f["dist/blog.html"] = `<html><script>var u="https://${HOST}/x"</script></html>`; });
  assert.ok(has(p, "inline script"));
});

test("planted: a loosened form-page CSP fails (extra connect-src source)", async () => {
  const p = await run((f) => { f["public/_headers"] = headersFor(HOME.replace("connect-src 'self'", "connect-src 'self' https://evil.example")); });
  assert.ok(has(p, "nothing else loosened"));
});

test("planted: 'unsafe-inline' added to the form-page CSP fails", async () => {
  const p = await run((f) => { f["public/_headers"] = headersFor(HOME.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")); });
  assert.ok(has(p, "nothing else loosened"));
});

test("planted: a form page without Turnstile's frame-src fails", async () => {
  const p = await run((f) => { f["public/_headers"] = headersFor(HOME.replace(`frame-src https://${HOST}`, "frame-src 'none'")); });
  assert.ok(has(p, "nothing else loosened"));
});

test("planted: the sitewide CSP naming the host fails", async () => {
  const p = await run((f) => { f["public/_headers"] = headersFor().replace("frame-src 'none'; connect-src 'self'; object-src 'none'\n", `frame-src 'none' https://${HOST}; connect-src 'self'; object-src 'none'\n`); });
  assert.ok(has(p, "sitewide CSP must keep"));
});

test("planted: connect-src naming Cloudflare fails", async () => {
  const p = await run((f) => { f["public/_headers"] = headersFor(HOME.replace("connect-src 'self'", `connect-src 'self' https://${HOST}`)); });
  assert.ok(has(p, "connect-src must stay"));
});

test("planted: a form page with no header block fails; so does a block that does not detach", async () => {
  assert.ok(has(await run((f) => { f["public/_headers"] = headersFor(HOME, ["/en"]); }), "no /pt block"));
  assert.ok(has(await run((f) => { f["public/_headers"] = headersFor().replace(/ {2}! Content-Security-Policy\n/g, ""); }), "must detach"));
});

test("planted: a non-PUBLIC_ key in the committed .env fails; a missing sitekey fails; a missing .env fails", async () => {
  assert.ok(has(await run((f) => { f[".env"] += "TURNSTILE_SECRET=x\n"; }), "non-PUBLIC_"));
  assert.ok(has(await run((f) => { f[".env"] = "PUBLIC_OTHER=1\n"; }), "does not define PUBLIC_TURNSTILE_SITEKEY"));
  assert.ok(has(await run((f) => { f[".env"] = null; }), ".env is missing"));
});

test("planted: the form on a non-form page fails; a form page without the form fails", async () => {
  assert.ok(has(await run((f) => { f["dist/blog.html"] = formHtml(); }), "not a form page"));
  assert.ok(has(await run((f) => { f["dist/pt.html"] = "<html><script type=\"module\" src=\"/assets/form.js\"></script></html>"; }), "pt.html has no contact form"));
});

test("planted: a form page that does not load the lazy script fails", async () => {
  const p = await run((f) => { f["dist/en.html"] = `<html><form id="contact-form" data-sitekey="0x4AAAAAAAreal_site_key_000000"></form></html>`; });
  assert.ok(has(p, "en.html does not load the contact-form script"));
});

test("folder-style routes (en/index.html) work too", async () => {
  const p = await run((f) => {
    f["dist/en/index.html"] = f["dist/en.html"]; f["dist/en.html"] = null;
    f["dist/pt/index.html"] = f["dist/pt.html"]; f["dist/pt.html"] = null;
  });
  assert.deepEqual(p, []);
});

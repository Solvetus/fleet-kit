import { test } from "node:test";
import assert from "node:assert/strict";
import { createTurnstile, TURNSTILE_SRC } from "../src/turnstile-client.mjs";

// A tiny DOM/Turnstile stand-in.
function setup({ trustedTypes = true, autoLoad = true, widgetToken = "tok-1" } = {}) {
  const listeners = {};
  const form = { addEventListener: (type, fn, opts) => { (listeners[type] ??= []).push({ fn, once: opts?.once }); } };
  const fire = (type) => { for (const l of (listeners[type] ?? []).splice(0)) l.fn(); };
  const attrs = new Map();
  const container = { setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k) };
  const scripts = [];
  const policyCalls = [];
  const win = {};
  const rendered = [];
  const resets = [];
  const api = { render: (el, cfg) => { rendered.push(cfg); return "w1"; }, reset: (id) => resets.push(id) };
  if (trustedTypes) win.trustedTypes = { createPolicy: (name, p) => { policyCalls.push(name); return { createScriptURL: p.createScriptURL }; } };
  const doc = {
    createElement: () => ({}),
    head: { appendChild: (s) => { scripts.push(s); if (autoLoad) queueMicrotask(() => { win.turnstile = api; s.onload(); }); } },
  };
  return { form, fire, container, attrs, scripts, policyCalls, win, doc, rendered, resets, api,
    make: (o = {}) => createTurnstile({ form, container, sitekey: "KEY", language: "pt", env: { window: win, document: doc }, ...o }) };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test("nothing loads until the form's first focusin; pointerdown also warms; once only", async () => {
  const t = setup(); t.make();
  assert.equal(t.scripts.length, 0);
  t.fire("focusin"); await tick();
  assert.equal(t.scripts.length, 1);
  t.fire("pointerdown"); await tick();
  assert.equal(t.scripts.length, 1, "second warm reuses the load");
  assert.equal(t.rendered.length, 1, "render once");
});

test("script src goes through the named Trusted Types policy, for that exact URL only", async () => {
  const t = setup(); t.make({ policyName: "my-loader" });
  assert.deepEqual(t.policyCalls, ["my-loader"]);
  t.fire("focusin"); await tick();
  assert.equal(t.scripts[0].src, TURNSTILE_SRC);
  assert.equal(t.scripts[0].async, true);
});

test("the policy refuses any other URL", () => {
  let captured;
  const t = setup(); t.win.trustedTypes.createPolicy = (_n, p) => { captured = p; return p; };
  t.make();
  assert.throws(() => captured.createScriptURL("https://evil.example/x.js"), /unexpected URL/);
  assert.equal(captured.createScriptURL(TURNSTILE_SRC), TURNSTILE_SRC);
});

test("without trustedTypes, a plain assignment is used", async () => {
  const t = setup({ trustedTypes: false }); t.make();
  t.fire("focusin"); await tick();
  assert.equal(t.scripts[0].src, TURNSTILE_SRC);
});

test("explicit render config: managed, interaction-only, action, language, no hidden field", async () => {
  const t = setup(); t.make();
  t.fire("focusin"); await tick();
  const c = t.rendered[0];
  assert.deepEqual([c.sitekey, c.action, c.language, c.appearance, c["response-field"]], ["KEY", "contact", "pt", "interaction-only", false]);
});

test("acquireToken waits for the widget callback and returns the token", async () => {
  const t = setup(); const ts = t.make();
  const p = ts.acquireToken(); await tick();
  t.rendered[0].callback("tok-9");
  assert.equal(await p, "tok-9");
  assert.equal(await ts.acquireToken(), "tok-9", "a ready token returns at once");
});

test("acquireToken times out with an empty string", async () => {
  const t = setup(); const ts = t.make({ waitMs: 20 });
  assert.equal(await ts.acquireToken(), "");
});

test("a load failure returns an empty token, reports it, and can retry", async () => {
  const errs = [];
  const t = setup({ autoLoad: false }); const ts = t.make({ onError: (k) => errs.push(k) });
  const p = ts.acquireToken(); await tick();
  t.scripts[0].onerror();
  assert.equal(await p, "");
  assert.deepEqual(errs, ["load"]);
  const p2 = ts.acquireToken(); await tick();
  assert.equal(t.scripts.length, 2, "a failed load is retried");
  t.win.turnstile = t.api; t.scripts[1].onload(); await tick();
  t.rendered[0].callback("ok");
  assert.equal(await p2, "ok");
});

test("error and expired callbacks settle to empty; error is reported", async () => {
  const errs = [];
  const t = setup(); const ts = t.make({ onError: (k) => errs.push(k), waitMs: 1000 });
  const p = ts.acquireToken(); await tick();
  t.rendered[0]["error-callback"]();
  assert.equal(await p, "");
  assert.deepEqual(errs, ["widget"]);
  t.rendered[0].callback("x"); t.rendered[0]["expired-callback"]();
  const p2 = ts.acquireToken(); t.rendered[0].callback("fresh");
  assert.equal(await p2, "fresh");
});

test("reset clears the token and resets the widget; before widget exists it is a no-op", async () => {
  const t = setup(); const ts = t.make();
  ts.reset(); assert.deepEqual(t.resets, []);
  const p = ts.acquireToken(); await tick();
  t.rendered[0].callback("one"); await p;
  ts.reset();
  assert.deepEqual(t.resets, ["w1"]);
  const p2 = ts.acquireToken(); t.rendered[0].callback("two");
  assert.equal(await p2, "two", "the old token is gone");
});

test("timeout-callback resets the widget; interactive callbacks toggle data-active", async () => {
  const t = setup(); t.make();
  t.fire("focusin"); await tick();
  t.rendered[0]["before-interactive-callback"]();
  assert.equal(t.attrs.has("data-active"), true);
  t.rendered[0]["after-interactive-callback"]();
  assert.equal(t.attrs.has("data-active"), false);
  t.rendered[0]["timeout-callback"]();
  assert.deepEqual(t.resets, ["w1"]);
});

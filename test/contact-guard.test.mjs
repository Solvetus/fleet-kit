import { test } from "node:test";
import assert from "node:assert/strict";
import * as guard from "../src/contact-guard.mjs";
import { contactGuardProblems } from "../src/gates.mjs";

const SECRET = "0x4AAAAAAAreal_secret_placeholder_000000";
const TEST_PASS = "1x0000000000000000000000000000000AA";
const good = (o = {}) => ({ success: true, hostname: "example.org", action: "contact", "error-codes": [], ...o });
const reply = (body, status = 200) => async () => new Response(JSON.stringify(body), { status });
const verify = (over, fetchImpl) => guard.verifyTurnstile({ token: "t", secret: SECRET, remoteip: "203.0.113.9", requestHost: "example.org", fetchImpl, ...over });

// The 11 named behaviours, asserted directly.
test("1 valid token passes", async () => assert.equal((await verify({}, reply(good()))).ok, true));
test("2 siteverify failure is rejected", async () => assert.equal((await verify({}, reply({ success: false, "error-codes": ["invalid-input-response"] }))).reason, "rejected"));
test("3 wrong hostname", async () => assert.equal((await verify({}, reply(good({ hostname: "evil.example" })))).reason, "hostname"));
test("4 wrong action", async () => assert.equal((await verify({}, reply(good({ action: "login" })))).reason, "action"));
test("5 a test secret never passes on a production host", async () => {
  const r = await verify({ secret: TEST_PASS }, reply({ success: true, hostname: "example.com" }));
  assert.deepEqual([r.ok, r.reason], [false, "test_secret_in_production"]);
  assert.equal((await verify({ secret: TEST_PASS, requestHost: "localhost" }, reply({ success: true, hostname: "example.com" }))).ok, true);
});
test("6 missing token", async () => assert.equal((await verify({ token: "" }, reply(good()))).reason, "missing_token"));
test("7 token over 2048", async () => assert.equal((await verify({ token: "x".repeat(2049) }, reply(good()))).reason, "token_too_long"));
test("8 retry then pass, one idempotency key", async () => {
  let calls = 0; const keys = new Set();
  const flaky = async (_u, init) => {
    calls++; keys.add(JSON.parse(init.body).idempotency_key);
    if (calls === 1) return new Response("", { status: 502 });
    if (calls === 2) return new Response(JSON.stringify({ success: false, "error-codes": ["internal-error"] }));
    return new Response(JSON.stringify(good()));
  };
  assert.equal((await verify({}, flaky)).ok, true);
  assert.deepEqual([calls, keys.size], [3, 1]);
});
test("9 honeypot", () => { assert.equal(guard.checkHoneypot({ botcheck: "on" }), "honeypot"); assert.equal(guard.checkHoneypot({ botcheck: "" }), null); });
test("10 too fast", () => { assert.equal(guard.checkTiming({ elapsed: 500 }), "too_fast"); assert.equal(guard.checkTiming({ elapsed: 3000 }), null); });
test("11 absent elapsed (no-JS post) is not judged here", () => assert.equal(guard.checkTiming({}), null));

test("fail closed: network error and non-JSON", async () => {
  assert.equal((await verify({}, async () => { throw new Error("down"); })).reason, "unavailable");
  assert.equal((await verify({}, async () => new Response("<html>"))).reason, "unavailable");
});
test("a plain rejection is not retried", async () => {
  let n = 0;
  await verify({}, async () => { n++; return new Response(JSON.stringify({ success: false, "error-codes": ["timeout-or-duplicate"] })); });
  assert.equal(n, 1);
});
test("TURNSTILE_VERIFY_ORIGIN style override: origin is used verbatim", async () => {
  let url;
  await verify({ origin: "http://127.0.0.1:9" }, async (u) => { url = u; return new Response(JSON.stringify(good())); });
  assert.equal(url, "http://127.0.0.1:9/turnstile/v0/siteverify");
});

// The shipped self-test (build gate) passes, and catches planted bugs in the guard.
test("shipped self-test passes on the real guard", async () => assert.deepEqual(await contactGuardProblems(), []));

const mutants = {
  "accepts any token": { ...guard, verifyTurnstile: async () => ({ ok: true }) },
  "ignores the honeypot": { ...guard, checkHoneypot: () => null },
  "ignores the timing": { ...guard, checkTiming: () => null },
  "fails open on an outage": { ...guard, verifyTurnstile: async (o) => { const r = await guard.verifyTurnstile(o); return r.reason === "unavailable" ? { ok: true } : r; } },
  "accepts a test secret in production": { ...guard, verifyTurnstile: (o) => guard.verifyTurnstile({ ...o, requestHost: "localhost" }) },
};
for (const [name, impl] of Object.entries(mutants)) {
  test(`self-test catches a guard that ${name}`, async () => assert.ok((await contactGuardProblems(impl)).length > 0));
}

/**
 * @solvetus/fleet-kit/contact-guard: honeypot, minimum time-to-submit and
 * Cloudflare Turnstile siteverify. Pure functions, no globals, no runtime
 * dependencies, no Worker APIs beyond fetch / crypto / AbortSignal.
 *
 * Order in the caller's handler:
 *   honeypot -> timing -> rate limit -> validation -> Turnstile -> [spam-guard hook] -> send
 * The spam-guard hook is a documented extension point (README), not code here:
 * a caller-supplied async check that runs after Turnstile and before anything
 * is sent.
 * Honeypot and timing failures are answered with a fake success and dropped
 * silently; Turnstile failures are answered with a visible, localised error.
 *
 * Fail closed: anything that is not a verified `success` for this host and the
 * "contact" action is a rejection, including a siteverify outage.
 *
 * Logging is the caller's job and carries only a `reason` (and Cloudflare's
 * error codes). Never the message, the fields or the IP.
 */

export const TURNSTILE_ACTION = "contact";
export const MIN_SUBMIT_MS = 3000;
const MAX_TOKEN_LENGTH = 2048; // Cloudflare's documented maximum
const ATTEMPT_TIMEOUT_MS = 5000;
const MAX_ATTEMPTS = 3;
const DEFAULT_VERIFY_ORIGIN = "https://challenges.cloudflare.com";

// Cloudflare's published test secrets (always pass / always fail / token
// already spent). A test secret answers hostname "example.com" and no action,
// so it is accepted ONLY when the request itself is local. In production it is
// a misconfiguration and fails closed.
const TEST_SECRETS = new Set([
  "1x0000000000000000000000000000000AA",
  "2x0000000000000000000000000000000AA",
  "3x0000000000000000000000000000000AA",
]);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/** Bots fill the hidden field. Returns a reason or null. */
export function checkHoneypot(data) {
  return typeof data?.botcheck === "string" && data.botcheck !== "" ? "honeypot" : null;
}

/**
 * `elapsed` is the milliseconds the page measured between loading the form
 * script and the submit. Below the minimum is a bot. Absent or not a finite
 * number (a native no-JS post) is not judged here: Turnstile fails that case.
 */
export function checkTiming(data, minMs = MIN_SUBMIT_MS) {
  const e = data?.elapsed;
  return typeof e === "number" && Number.isFinite(e) && e < minMs ? "too_fast" : null;
}

/**
 * Verify a Turnstile token. Returns { ok, reason, codes }.
 * `requestHost` is the hostname the request arrived on; siteverify must report
 * the same one. `fetchImpl` and `origin` exist for tests and CI only.
 */
export async function verifyTurnstile({
  token,
  secret,
  remoteip,
  requestHost,
  fetchImpl = fetch,
  origin = DEFAULT_VERIFY_ORIGIN,
}) {
  if (typeof token !== "string" || token.length === 0) return { ok: false, reason: "missing_token" };
  if (token.length > MAX_TOKEN_LENGTH) return { ok: false, reason: "token_too_long" };
  if (typeof secret !== "string" || secret.length === 0) return { ok: false, reason: "no_secret" };

  const testMode = TEST_SECRETS.has(secret);
  if (testMode && !LOCAL_HOSTS.has(requestHost)) return { ok: false, reason: "test_secret_in_production" };

  // One key per submission: a retry of the same validation is safe, a second
  // submission is a new validation.
  const body = JSON.stringify({
    secret,
    response: token,
    ...(remoteip ? { remoteip } : {}),
    idempotency_key: crypto.randomUUID(),
  });

  let result = null;
  let codes = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetchImpl(`${origin}/turnstile/v0/siteverify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
      });
      if (res.status >= 500) throw new Error("siteverify 5xx");
      result = await res.json();
      codes = Array.isArray(result?.["error-codes"]) ? result["error-codes"] : [];
      if (result?.success !== true && codes.includes("internal-error") && attempt < MAX_ATTEMPTS) continue;
      break;
    } catch {
      result = null;
    }
  }
  if (result === null) return { ok: false, reason: "unavailable" };
  if (result.success !== true) return { ok: false, reason: "rejected", codes };

  if (testMode) {
    // Documented test response: hostname example.com, no action.
    if (result.hostname !== "example.com") return { ok: false, reason: "hostname" };
    return { ok: true };
  }
  if (result.hostname !== requestHost) return { ok: false, reason: "hostname" };
  if (result.action !== TURNSTILE_ACTION) return { ok: false, reason: "action" };
  return { ok: true };
}

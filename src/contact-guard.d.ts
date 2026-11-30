export const TURNSTILE_ACTION: "contact";
export const MIN_SUBMIT_MS: 3000;
/** Returns "honeypot" when the hidden `botcheck` field is non-empty, else null. */
export function checkHoneypot(data: unknown): "honeypot" | null;
/** Returns "too_fast" when `elapsed` is a finite number below minMs, else null. */
export function checkTiming(data: unknown, minMs?: number): "too_fast" | null;
export interface TurnstileVerdict {
  ok: boolean;
  reason?: "missing_token" | "token_too_long" | "no_secret" | "test_secret_in_production" | "unavailable" | "rejected" | "hostname" | "action";
  codes?: string[];
}
export function verifyTurnstile(options: {
  token: unknown;
  secret: unknown;
  remoteip?: string;
  requestHost: string;
  fetchImpl?: typeof fetch;
  origin?: string;
}): Promise<TurnstileVerdict>;

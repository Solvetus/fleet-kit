export const TURNSTILE_SRC: string;
export interface TurnstileOptions {
  form: HTMLFormElement;
  container: HTMLElement;
  sitekey: string;
  action?: string;
  language?: string;
  waitMs?: number;
  policyName?: string;
  onError?: (kind: "load" | "widget") => void;
  env?: { window?: unknown; document?: unknown };
}
export interface TurnstileHandle {
  warm(): Promise<void>;
  acquireToken(): Promise<string>;
  reset(): void;
}
export function createTurnstile(options: TurnstileOptions): TurnstileHandle;

/**
 * @solvetus/fleet-kit/turnstile-client: the browser half of the contact-form
 * spam check. Loads Cloudflare Turnstile lazily, renders it explicitly in
 * Managed mode and hands the form a single-use token.
 *
 * Nothing reaches challenges.cloudflare.com on page load: the script is
 * injected on the form's first focusin or pointerdown. The script URL is set
 * through a named Trusted Types policy that allows that one URL and nothing
 * else (a plain assignment is used where trustedTypes does not exist).
 *
 *   const ts = createTurnstile({ form, container, sitekey, language });
 *   const token = await ts.acquireToken();   // "" = failed, show your error
 *   ... POST { turnstile: token } ...
 *   ts.reset();                              // after EVERY attempt that reached the server
 */

export const TURNSTILE_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/**
 * @param {object} o
 * @param {HTMLFormElement} o.form        listened on for the first focusin / pointerdown
 * @param {HTMLElement} o.container       Turnstile renders here; gets `data-active` while it asks for interaction
 * @param {string} o.sitekey              public site key
 * @param {string} [o.action]             must match the server's expected action (default "contact")
 * @param {string} [o.language]           page language (Cloudflare offers en pt fr es it …)
 * @param {number} [o.waitMs]             how long acquireToken waits for a token (default 15000)
 * @param {string} [o.policyName]         Trusted Types policy name (default "turnstile-loader")
 * @param {(kind: "load" | "widget") => void} [o.onError]  load failure / widget error, for reporting
 * @param {{ window?: Window, document?: Document }} [o.env]  tests only
 */
export function createTurnstile({
  form,
  container,
  sitekey,
  action = "contact",
  language,
  waitMs = 15000,
  policyName = "turnstile-loader",
  onError,
  env = {},
}) {
  const win = env.window ?? window;
  const doc = env.document ?? document;

  // Named policy, scoped to this one URL (never a pass-through).
  const policy = win.trustedTypes?.createPolicy(policyName, {
    createScriptURL: (u) => {
      if (u !== TURNSTILE_SRC) throw new TypeError(`${policyName}: unexpected URL`);
      return u;
    },
  });

  let loading = null;
  let widgetId = null;
  let token = "";
  const waiters = [];
  const settle = (t) => {
    token = t;
    waiters.splice(0).forEach((w) => w(t));
  };

  const load = () =>
    (loading ??= new Promise((resolve, reject) => {
      if (win.turnstile) return resolve(win.turnstile);
      const s = doc.createElement("script");
      s.src = policy ? policy.createScriptURL(TURNSTILE_SRC) : TURNSTILE_SRC;
      s.async = true;
      s.onload = () => (win.turnstile ? resolve(win.turnstile) : reject(new Error("turnstile missing")));
      s.onerror = () => {
        loading = null;
        reject(new Error("turnstile load failed"));
      };
      doc.head.appendChild(s);
    }));

  const ensureWidget = async () => {
    const ts = await load();
    if (widgetId !== null) return;
    widgetId = ts.render(container, {
      sitekey,
      action,
      language,
      appearance: "interaction-only",
      "response-field": false,
      callback: (t) => settle(t),
      "expired-callback": () => settle(""),
      "error-callback": () => {
        onError?.("widget");
        settle("");
      },
      "timeout-callback": () => ts.reset(widgetId),
      "before-interactive-callback": () => container.setAttribute("data-active", ""),
      "after-interactive-callback": () => container.removeAttribute("data-active"),
    });
  };

  const warm = () =>
    ensureWidget().catch(() => {
      onError?.("load");
    });
  form.addEventListener("focusin", warm, { once: true });
  form.addEventListener("pointerdown", warm, { once: true });

  return {
    warm,
    /** Resolves with a token, or "" on load failure, widget error or timeout. */
    async acquireToken() {
      try {
        await ensureWidget();
      } catch {
        onError?.("load");
        return "";
      }
      if (token) return token;
      return new Promise((resolve) => {
        const to = setTimeout(() => resolve(""), waitMs);
        waiters.push((t) => {
          clearTimeout(to);
          resolve(t);
        });
      });
    },
    /** A token is single-use: call after every attempt that reached the server. */
    reset() {
      token = "";
      if (widgetId !== null) win.turnstile.reset(widgetId);
    },
  };
}

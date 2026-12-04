# @solvetus/fleet-kit

Two things for Solvetus fleet sites. (1) Contact-form spam protection on Cloudflare: a honeypot, a minimum time-to-submit and **fail-closed Cloudflare Turnstile verification** on the server, a lazy browser loader, and build gates that keep it that way. (2) Since 1.1.0, a static **savable-entry check for Sveltia CMS sites** (`cms-check`). MIT, **no runtime dependencies**, framework-agnostic core with a thin Astro integration.

Extracted from [solvetus.com](https://solvetus.com) (v2.45.0), which consumes this package itself.

| Subpath | What it is | Runs in |
|---|---|---|
| `@solvetus/fleet-kit/contact-guard` | `checkHoneypot`, `checkTiming`, `verifyTurnstile` | Worker / any server |
| `@solvetus/fleet-kit/turnstile-client` | `createTurnstile`: lazy load, explicit render, Trusted Types, token await, reset | browser |
| `@solvetus/fleet-kit/gates` | build gates (CSP scope, form-pages-only, site key, `.env`, guard self-test) | Node, build time |
| `@solvetus/fleet-kit/astro` | Astro integration that runs the gates after `astro build` | Node, build time |
| `fleet-kit-check` (bin) | the same gates for non-Astro build chains | Node, build time |
| `@solvetus/fleet-kit/cms-check` | `cmsCheckProblems`: is every Sveltia entry savable, and can a save change content? | Node, build time |
| `fleet-kit-cms-check` (bin) | the same check as a command | Node, build time |

Install, exact-pinned: `npm i -E @solvetus/fleet-kit`.

## Server: the guard

```js
import { checkHoneypot, checkTiming, verifyTurnstile } from "@solvetus/fleet-kit/contact-guard";

async function handleContact(data, request, env) {
  // 1. Honeypot and timing: answer with a FAKE success and drop, so a bot learns nothing.
  const dropped = checkHoneypot(data) ?? checkTiming(data);
  if (dropped) { console.log({ evt: "contact-reject", reason: dropped }); return json(200, { ok: true }); }

  // 2. Your rate limit, then your field validation (422). Validate BEFORE Turnstile:
  //    a token is single-use, so a visitor who only has to fix a field must not lose theirs.

  // 3. Turnstile. Fail closed: no verified token for THIS host and the "contact" action, no mail.
  const verdict = await verifyTurnstile({
    token: data?.turnstile,
    secret: env.TURNSTILE_SECRET,
    remoteip: request.headers.get("CF-Connecting-IP") || undefined,
    requestHost: new URL(request.url).hostname,
    origin: env.TURNSTILE_VERIFY_ORIGIN || undefined, // CI points this at 127.0.0.1:9 so it can never call out
  });
  if (!verdict.ok) {
    console.log({ evt: "contact-reject", reason: verdict.reason, codes: verdict.codes }); // never the IP, body or fields
    return json(403, { ok: false, error: "verification" });
  }

  // 4. SPAM-GUARD hook (extension point, see below) — then send.
  // if (await spamGuard(data, request)) return json(200, { ok: true }); // or 403, never reach the mailer
  return send(data);
}
```

What `verifyTurnstile` does: rejects a missing, non-string or over-2048-character token and a missing secret before any network call; POSTs JSON to `<origin>/turnstile/v0/siteverify` with `secret`, `response`, `remoteip` and one `idempotency_key` per submission; makes up to 3 attempts on a network error, a 5xx or `internal-error` (same key, 5 s timeout each); requires `success === true`, `hostname === requestHost` and `action === "contact"`; any exception is `{ ok: false, reason: "unavailable" }`.

**Test secrets.** Cloudflare's three published test secrets answer `hostname: "example.com"` and no `action`, so they cannot prove the hostname and action checks. The guard accepts one only when `requestHost` is `localhost` or `127.0.0.1`; anywhere else it fails closed with `test_secret_in_production`. A test secret can never pass in production. The hostname and action checks are proven by one real submit after deploy.

Return shape: `{ ok, reason?, codes? }`. Reasons: `missing_token`, `token_too_long`, `no_secret`, `test_secret_in_production`, `unavailable`, `rejected`, `hostname`, `action`.

### The SPAM-GUARD extension point (documented, not built)

Between Turnstile and the mailer there is room for **one pluggable async check** — StopForumSpam, a disposable-email list, your own blocklist. The kit ships no code for it: you add an `await spamGuard(data, request)` at that point. A rejection should be answered like the honeypot (fake 200 plus a log line) or with a 403, and must never reach the mailer. A central implementation may become a later kit subpath; the call site stays the same.

## Browser: the loader

```js
import { createTurnstile } from "@solvetus/fleet-kit/turnstile-client";

const ts = createTurnstile({
  form,                                   // listened on for the first focusin / pointerdown (once each)
  container: form.querySelector("#cf-turnstile"),
  sitekey: form.dataset.sitekey,          // PUBLIC_TURNSTILE_SITEKEY, rendered into the page
  language: document.documentElement.lang,
  // action: "contact", waitMs: 15000, policyName: "turnstile-loader", onError: (kind) => {} // kind: "load" | "widget"
});

// on submit:
const token = await ts.acquireToken();    // "" on load failure, widget error or timeout: show your localised error
// POST { ..., turnstile: token, elapsed: Math.round(performance.now() - t0) }
ts.reset();                               // after EVERY attempt that reached the server, and on "send another"
```

Nothing reaches `challenges.cloudflare.com` on page load. The script is injected on the visitor's first focus or touch of the form, Managed mode, `appearance: "interaction-only"`, so it stays invisible unless Cloudflare needs an interaction (the container then gets `data-active`). The script URL is set through a named **Trusted Types** policy (`turnstile-loader`) that allows that one URL and nothing else; without `trustedTypes` a plain assignment is used. Give the container no height while empty.

Markup contract: a `<form id="contact-form" data-sitekey="…">` on the form pages only, a hidden text input named `botcheck` (`tabindex="-1" autocomplete="off"`, inside an `aria-hidden` visually-hidden wrapper, value forwarded to the server), and an empty `<div id="cf-turnstile">`. A no-JS post carries no token and is refused with a visible message.

## CSP

On the form pages only, Turnstile needs `https://challenges.cloudflare.com` in `script-src` and `frame-src`. `connect-src` is needed only for pre-clearance, which the kit keeps off. In a Cloudflare `_headers` file, give each form page a block that detaches the sitewide policy and restates it with exactly those two additions:

```
/en
  ! Content-Security-Policy
  Content-Security-Policy: <sitewide policy>; with script-src and frame-src gaining https://challenges.cloudflare.com
```

Every other page keeps `frame-src 'none'`. The `api.js` script must not be proxied or cached.

## Gates

```js
import { turnstileDistProblems } from "@solvetus/fleet-kit/gates";
const problems = await turnstileDistProblems({ formPages: ["/en", "/pt"], exclude: (rel) => rel.startsWith("admin/") });
```

Or `fleet-kit-check --form-pages /en,/pt [--dist dist] [--headers public/_headers] [--env .env] [--form-id contact-form] [--exclude '^admin/']`, or the Astro integration (`integrations: [fleetKit({ formPages: ["/en", "/pt"] })]`, fails `astro build`).

| Gate | Fails when |
|---|---|
| guard self-test | the guard accepts a bad token, a wrong host or action, a test secret in production, or fails open; honeypot or timing broken |
| CSP scope | a form page's CSP differs from the sitewide policy by anything other than the host in `script-src` and `frame-src`; the block does not detach the sitewide policy; the sitewide policy names the host or loses `frame-src 'none'`; `connect-src` names Cloudflare |
| form pages only | the host appears in markup, in an inline script, or in the JS of any page that is not a form page; a form page does not load the lazy loader |
| site key | a form page has an empty `data-sitekey`; a Cloudflare **test** key (`1x…`, `2x…`, `3x…`) in a build without `ALLOW_TEST_TURNSTILE=1`; the form appears on a non-form page |
| `.env` | the committed `.env` holds a key not starting with `PUBLIC_`, or lacks `PUBLIC_TURNSTILE_SITEKEY` |

`ALLOW_TEST_TURNSTILE=1` is for the local end-to-end build only (Cloudflare's test keys: sitekey `1x00000000000000000000AA`, secret `1x0000000000000000000000000000000AA`).

## CMS check (Sveltia)

`fleet-kit-cms-check [--root .] [--config public/admin/config.yml] [--rules savable,declared,comments,whitespace] [--normalise]` reads the site's Sveltia `config.yml` and every content file it names (YAML, JSON, Markdown front matter; `multiple_folders`, `multiple_files`, `{{locale}}` file paths and `single_file`), and exits 1 on any problem. Put it at the start of `npm run build`. It needs the `yaml` package in the site (an optional peer dependency; nothing else is required).

| Rule | Fails when | Why it matters |
|---|---|---|
| `savable` | a field Sveltia treats as required is empty (`required` defaults to true; an empty list counts as empty); a list is outside `min`/`max`; a string breaks its `pattern`; a number is outside `min`/`max` or not a number; a select holds a value that is not an option | Sveltia refuses to save the entry, so the owner cannot edit it |
| `declared` | a content file has a key (or a markdown body) that `config.yml` does not declare | Sveltia drops it on the next save |
| `comments` | a `#` comment in a YAML file or in front matter, one finding per comment line. After a plain (unquoted) value on the same line it reads "a ' #' ends a plain YAML value; quote it if it was text" (since 1.1.1) | Sveltia drops comments on save, so nothing meaningful may live there; and in a plain value ` #` starts a comment, so the rest of the sentence was never part of the value (`title: after the #, which` parses as `after the`) |
| `whitespace` | a string starts or ends with whitespace (NBSP and U+202F included) | Sveltia trims it on save; the template must own the spacing |

Sveltia semantics used: with i18n on, a field is checked in the default locale, and in the other locales only when it has `i18n: true`; an optional object or list that is empty is not descended into; `hidden` and `code` fields are skipped. This is a fast static approximation: the ground truth is a real save in Sveltia's local-repository mode, which the private `solvetus-OPS-fleetkit` repo's `tools/cms-harness` automates. Not covered: TOML files, `nested` folder collections, `filter`, and editor-side widget limits (for example image types).

**Before a normalisation pass** (saving every entry once so the files take the CMS's own form), run `fleet-kit-cms-check --normalise`. It exits 1 while any comment is not part of the leading block at line 1 of its file (line 1 of the YAML: in a Markdown file, the line after `---`), and prints each file and line. The save drops every comment, so a leading header block that has already been moved to a `config.yml` hint or the repo docs is fine; any other comment is either text that was cut short or a note that would vanish without anyone deciding so. On success it says how many leading comment lines the save will drop.

```js
import { cmsCheckProblems } from "@solvetus/fleet-kit/cms-check";
const problems = cmsCheckProblems({ root: ".", rules: ["savable", "declared"] }); // [] = pass
const blockers = cmsCheckProblems({ root: ".", normalise: true });                // [] = normalisation may start
```

## Tests and releases

`npm test` (`node --test`, no dependencies): the guard's 11 behaviours asserted directly, the shipped self-test and five planted-bug guards it must catch, the loader against a stubbed DOM, and one planted failure per gate over a throwaway dist, and for the CMS check a clean fixture site plus one planted failure per rule, per i18n structure and per 1.1.1 behaviour (plain-value cut, the normalise gate). The test suite needs `npm ci` (the one devDependency is `yaml`, for the CMS check fixtures). Semver; see [CHANGELOG](CHANGELOG.md). A `v*` tag creates the GitHub Release from the tag message (`release.yml`, `gh` CLI only) and publishes to npm through GitHub OIDC trusted publishing, with provenance (`publish.yml`, no token stored). Verify an install with `npm audit signatures`; 1.0.0 was published by hand and has no provenance, 1.0.1 and later do.

## License

MIT. The country legal profiles, privacy-policy templates and rollout procedure that go with this kit are private and are generated into each site's own repository.

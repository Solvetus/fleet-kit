# Changelog

All notable changes. Semver.

## 1.0.1 — 2026-11-30

No code change. First release published by the `publish.yml` workflow through GitHub OIDC trusted publishing, with npm provenance. 1.0.0 was published by hand to create the package.

- README: how releases are published and how to verify provenance (`npm audit signatures`).

## 1.0.0 — 2026-11-30

First release, extracted from solvetus.com v2.45.0.

- `contact-guard`: honeypot, minimum time-to-submit and fail-closed Turnstile `verifyTurnstile` (hostname and action checks, test-secret mode that is local-only, idempotency key, up to 3 attempts, `origin` override for CI).
- `turnstile-client`: `createTurnstile`, lazy on first focusin / pointerdown, explicit Managed render, named Trusted Types policy, token await with timeout, reset, error hook.
- `gates`: guard self-test, CSP scope, form-pages-only, site key and test-key guard, public-only `.env`; `turnstileDistProblems` runs them over a dist.
- `astro`: integration that runs the gates after `astro build`. `fleet-kit-check` CLI for other build chains.
- The SPAM-GUARD hook is a documented extension point only.

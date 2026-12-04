# Changelog

All notable changes. Semver.

## 1.1.1 — 2026-12-04

The CMS check names a value cut short by ` #`, and gets a gate for normalisation passes. The Turnstile code (`contact-guard`, `turnstile-client`, `gates`, `astro`) is byte-identical to 1.1.0.

- `comments` rule: a comment that follows a plain (unquoted) value on the same line is reported as "a ' #' ends a plain YAML value; quote it if it was text", with the comment text, file and line. In 1.1.0 this was a generic comment finding, and removing the "comment" deleted the rest of a sentence (solvetus.com, English Subsigno page, 2026-12-04).
- Comments are now read from the YAML syntax tree: exact line numbers, one finding per comment line (1.1.0 reported one per comment block, at an approximate line). On the solvetus.com tree before its 2026-12-04 cleanup both versions flag the same 60 files.
- `--normalise` (CLI) / `normalise: true` (API): the gate before a normalisation pass. Exits 1 while any comment is not part of the leading block at line 1 of the YAML, printing each file and line; findings of the other rules do not block it.
- Tests: one planted failure per new behaviour (plain-value cut in YAML, a list item and front matter; normalise refusing an inline comment, a comment between keys and a block not at line 1; the CLI exit codes), plus a guard that other comments keep the generic message. 22 CMS tests, 74 in all.

## 1.1.0 — 2026-12-03

New: a static savable-entry check for Sveltia CMS sites. The Turnstile code (`contact-guard`, `turnstile-client`, `gates`, `astro`) is byte-identical to 1.0.1.

- `cms-check` subpath (`cmsCheckProblems`) and `fleet-kit-cms-check` bin. Reads the site's Sveltia `config.yml` and content files and reports four rules: `savable` (a required field that is empty, list min/max, pattern, number range, select options), `declared` (a key config does not declare), `comments` (a `#` comment), `whitespace` (a string with whitespace at its edge).
- `yaml` is an optional peer dependency, resolved from the site; the kit still has no runtime dependencies.
- Fix: `bin` paths are written without `./`, so `npm publish` no longer prints "bin[fleet-kit-check] … was invalid and removed" (the bin link worked before as well).
- Tests: a clean fixture site plus one planted failure per rule and per i18n structure (16 tests, 68 in all). `yaml` 2.9.1 is the kit's only devDependency; `ci.yml` and `publish.yml` run `npm ci` before the tests.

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

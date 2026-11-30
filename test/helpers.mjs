import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const H = "challenges.cloudflare.com";
export const KEY = "0x4AAAAAAAreal_site_key_000000";
const SITEWIDE = "default-src 'self'; script-src 'self' 'sha256-aaa'; frame-src 'none'; connect-src 'self'; object-src 'none'";
const HOME = `default-src 'self'; script-src 'self' 'sha256-aaa' https://${H}; frame-src https://${H}; connect-src 'self'; object-src 'none'`;

export const headersFor = (homeCsp = HOME, routes = ["/en", "/pt"]) =>
  `/*\n  X-Frame-Options: DENY\n  Content-Security-Policy: ${SITEWIDE}\n\n` +
  routes.map((r) => `${r}\n  ! Content-Security-Policy\n  Content-Security-Policy: ${homeCsp}\n`).join("\n");

const formHtml = (key = KEY) => `<html><body><form id="contact-form" data-sitekey="${key}"></form><script type="module" src="/assets/form.js"></script></body></html>`;

/** Builds a throwaway site (dist/, public/_headers, .env). `mutate(files)` edits the file map before writing. */
export function makeSite(mutate = () => {}) {
  const root = mkdtempSync(join(tmpdir(), "fleet-kit-"));
  const files = {
    "public/_headers": headersFor(),
    ".env": `PUBLIC_TURNSTILE_SITEKEY=${KEY}\n`,
    "dist/en.html": formHtml(),
    "dist/pt.html": formHtml(),
    "dist/blog.html": `<html><body><p>hi</p><script type="module" src="/assets/app.js"></script></body></html>`,
    "dist/admin/index.html": `<html><body><script src="https://${H}/x.js"></script></body></html>`,
    "dist/assets/form.js": `const s="https://${H}/turnstile/v0/api.js";`,
    "dist/assets/app.js": `console.log("no cloudflare here")`,
  };
  mutate(files);
  for (const [rel, content] of Object.entries(files)) {
    if (content === null) continue;
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
  }
  const o = (extra = {}) => ({
    formPages: ["/en", "/pt"],
    dist: join(root, "dist"),
    headers: join(root, "public/_headers"),
    env: join(root, ".env"),
    exclude: (rel) => rel.startsWith("admin/"),
    selfTest: false,
    ...extra,
  });
  return { root, files, opts: o };
}
export { H as HOST, HOME, formHtml };

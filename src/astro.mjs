/**
 * @solvetus/fleet-kit/astro: a thin Astro integration. After the build it runs
 * the Turnstile dist gates and fails the build on any problem.
 *
 *   // astro.config.mjs
 *   import fleetKit from "@solvetus/fleet-kit/astro";
 *   export default defineConfig({ integrations: [fleetKit({ formPages: ["/en", "/pt"] })] });
 *
 * Options are those of turnstileDistProblems (gates.mjs) except `dist`, which
 * Astro supplies. Sites whose build chain already runs a dist checker can call
 * turnstileDistProblems from it instead.
 */
import { fileURLToPath } from "node:url";
import { turnstileDistProblems } from "./gates.mjs";

export default function fleetKit(options) {
  if (!options?.formPages?.length) throw new Error("@solvetus/fleet-kit/astro: formPages is required, e.g. ['/en', '/pt']");
  return {
    name: "@solvetus/fleet-kit",
    hooks: {
      "astro:build:done": async ({ dir }) => {
        const problems = await turnstileDistProblems({ ...options, dist: fileURLToPath(dir) });
        if (problems.length) throw new Error(`@solvetus/fleet-kit: ${problems.length} problem(s)\n${problems.join("\n")}`);
      },
    },
  };
}

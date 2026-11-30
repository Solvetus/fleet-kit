import { test } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import fleetKit from "../src/astro.mjs";
import { makeSite, formHtml } from "./helpers.mjs";

const hook = (s, extra) => fleetKit({ ...s.opts(extra), dist: undefined }).hooks["astro:build:done"];
const dir = (s) => pathToFileURL(s.root + "/dist/");

test("requires formPages", () => assert.throws(() => fleetKit({}), /formPages is required/));
test("passes a clean build", async () => {
  const s = makeSite();
  await hook(s)({ dir: dir(s) });
});
test("fails the build on a planted problem, listing it", async () => {
  const s = makeSite((f) => { f["dist/pt.html"] = formHtml("1x00000000000000000000AA"); });
  await assert.rejects(hook(s)({ dir: dir(s) }), /TEST site key/);
});

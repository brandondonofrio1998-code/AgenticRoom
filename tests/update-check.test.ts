import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error plain ESM helper without types
import { freeName, newer, pickDmg } from "../desktop/update-check.mjs";

test("newer compares versions numerically", () => {
  assert.equal(newer("0.4.1", "0.4.0"), true);
  assert.equal(newer("0.10.0", "0.9.9"), true);
  assert.equal(newer("0.4.0", "0.4.0"), false);
  assert.equal(newer("0.3.9", "0.4.0"), false);
});

test("pickDmg matches the chip", () => {
  const release = { assets: [{ name: "AgenticRoom-1-mac-intel.dmg" }, { name: "AgenticRoom-1-mac-apple-silicon.dmg" }, { name: "x.exe" }] };
  assert.match(pickDmg(release, "arm64").name, /apple-silicon/);
  assert.match(pickDmg(release, "x64").name, /intel/);
  assert.equal(pickDmg({ assets: [] }, "arm64"), null);
});

test("freeName never overwrites", () => {
  const taken = new Set(["a.dmg", "a (2).dmg"]);
  assert.equal(freeName("b.dmg", (n: string) => taken.has(n)), "b.dmg");
  assert.equal(freeName("a.dmg", (n: string) => taken.has(n)), "a (3).dmg");
});

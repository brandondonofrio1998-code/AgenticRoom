import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { THEME_IDS } from "../lib/types";
import { readSettings, resetVault, saveSettings } from "../lib/vault";

test("every theme is saved and read back, and unknown ones fall back", () => {
  process.env.HOST_VAULT = fs.mkdtempSync(path.join(os.tmpdir(), "theme-vault-"));
  resetVault();
  for (const id of THEME_IDS) {
    saveSettings({ theme: id });
    assert.equal(readSettings().theme, id);
  }
  saveSettings({ theme: "nonsense" as never });
  assert.equal(readSettings().theme, THEME_IDS[THEME_IDS.length - 1]);
});

test("every theme has a style block and a picker entry", () => {
  const css = fs.readFileSync("app/globals.css", "utf8") + fs.readFileSync("app/themes.css", "utf8");
  const picker = fs.readFileSync("components/host/settings-dialog.tsx", "utf8");
  for (const id of THEME_IDS) {
    if (id !== "phosphor") assert.match(css, new RegExp(`\\[data-theme="${id}"\\]\\s*\\{`), `${id} palette`);
    assert.match(picker, new RegExp(`id: "${id}"`), `${id} in picker`);
  }
});

test("themes ship no trademarked artwork or font files", () => {
  const css = fs.readFileSync("app/themes.css", "utf8");
  assert.doesNotMatch(css, /url\(/);
  assert.doesNotMatch(css, /@font-face/);
});

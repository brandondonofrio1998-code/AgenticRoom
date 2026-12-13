import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { DARK_THEMES, NO_FLASH_SCRIPT, APPEARANCE_KEY, resolveMode } from "../lib/appearance";
import { COLOR_MODES, THEME_IDS } from "../lib/types";
import { readSettings, saveSettings } from "../lib/vault";

test("light themes follow the computer; dark themes stay dark in System mode", () => {
  assert.equal(resolveMode("material", "system", true), "dark");
  assert.equal(resolveMode("material", "system", false), "light");
  assert.equal(resolveMode("phosphor", "system", false), "dark");
  assert.equal(resolveMode("phosphor", "light", true), "light");
  assert.equal(resolveMode("material", "dark", false), "dark");
});

test("the color mode is saved, defaults to System, and ignores junk", () => {
  process.env.HOST_VAULT = fs.mkdtempSync(path.join(os.tmpdir(), "mode-vault-"));
  assert.equal(readSettings().colorMode, "system");
  for (const mode of COLOR_MODES) {
    saveSettings({ colorMode: mode });
    assert.equal(readSettings().colorMode, mode);
  }
  saveSettings({ colorMode: "purple" as never });
  assert.equal(readSettings().colorMode, "dark");
});

test("every theme has a palette for the mode it does not natively have", () => {
  const css = fs.readFileSync("app/modes.css", "utf8");
  for (const id of THEME_IDS) {
    const other = DARK_THEMES.includes(id) ? "light" : "dark";
    assert.match(css, new RegExp(`html\\[data-theme="${id}"\\]\\[data-mode="${other}"\\]\\s*\\{`), `${id} ${other}`);
  }
});

test("the no-flash script sets the attributes the same way resolveMode does", () => {
  for (const theme of THEME_IDS) {
    for (const mode of COLOR_MODES) {
      for (const systemDark of [true, false]) {
        const attrs: Record<string, string> = { "data-theme": "phosphor" };
        const document = { documentElement: { getAttribute: (k: string) => attrs[k], setAttribute: (k: string, v: string) => (attrs[k] = v) } };
        const window = { matchMedia: () => ({ matches: systemDark }) };
        const localStorage = { getItem: (k: string) => (k === APPEARANCE_KEY ? JSON.stringify({ theme, mode }) : null) };
        vm.runInNewContext(NO_FLASH_SCRIPT, { document, window, localStorage });
        assert.equal(attrs["data-theme"], theme);
        assert.equal(attrs["data-mode"], resolveMode(theme, mode, systemDark), `${theme} ${mode} ${systemDark}`);
      }
    }
  }
});

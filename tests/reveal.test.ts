import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { POST as revealRoute } from "../app/api/projects/reveal/route";
import { addProject, resetVault } from "../lib/vault";

const ask = (body: object, origin?: string) =>
  revealRoute(
    new Request("http://127.0.0.1:3847/api/projects/reveal", {
      method: "POST",
      headers: { host: "127.0.0.1:3847", "content-type": "application/json", ...(origin ? { origin } : {}) },
      body: JSON.stringify(body),
    }),
  );

test("show in folder resolves a project folder and its files, and refuses escapes", async () => {
  process.env.HOST_VAULT = fs.mkdtempSync(path.join(os.tmpdir(), "reveal-vault-"));
  resetVault();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "reveal-project-"));
  fs.writeFileSync(path.join(folder, "notes.md"), "hi");
  const project = addProject({ path: folder });

  const dir = await (await ask({ project: project.id })).json();
  assert.equal(dir.path, path.resolve(folder));
  assert.equal(dir.isFolder, true);

  const file = await (await ask({ project: project.id, file: "notes.md" })).json();
  assert.equal(file.path, path.join(path.resolve(folder), "notes.md"));
  assert.equal(file.isFolder, false);

  assert.equal((await ask({ project: project.id, file: "../outside.txt" })).status, 400);
  assert.equal((await ask({ project: project.id, file: "missing.md" })).status, 400);
  assert.equal((await ask({ project: "nope" })).status, 400);
  assert.equal((await ask({ project: project.id }, "https://evil.example")).status, 403);
});

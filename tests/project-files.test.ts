import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DELETE as deleteNoteRoute, PATCH as renameNoteRoute } from "../app/api/notes/route";
import { POST as revealRoute } from "../app/api/projects/reveal/route";
import { GET as previewRoute, POST as createRoute } from "../app/api/projects/files/route";
import { POST as importRoute } from "../app/api/projects/import/route";
import { addProject, listNotes, projectFiles, readCanvas, resetVault, writeJson, writeText } from "../lib/vault";

const headers = { host: "127.0.0.1:3847", "content-type": "application/json" };
const post = (url: string, body: object) =>
  new Request(`http://127.0.0.1:3847${url}`, { method: "POST", headers, body: JSON.stringify(body) });

function freshProject() {
  process.env.HOST_VAULT = fs.mkdtempSync(path.join(os.tmpdir(), "files-vault-"));
  resetVault();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "files-project-"));
  return { folder, project: addProject({ path: folder }) };
}

test("new files and folders are made inside the project, and bad names are refused", async () => {
  const { folder, project } = freshProject();
  assert.equal((await createRoute(post("/api/projects/files", { project: project.id, kind: "file", name: "docs/plan.md" }))).status, 200);
  assert.ok(fs.existsSync(path.join(folder, "docs", "plan.md")));
  assert.equal((await createRoute(post("/api/projects/files", { project: project.id, kind: "folder", name: "empty" }))).status, 200);
  assert.deepEqual(projectFiles(project).map((file) => file.name), ["docs/plan.md", "empty/"]);
  for (const name of ["docs/plan.md", "../out.md", "a/../../b", "bad:name", "con.txt", "", "  "]) {
    assert.equal((await createRoute(post("/api/projects/files", { project: project.id, kind: "file", name }))).status, 400, name);
  }
});

test("dropped files are copied in without overwriting anything", async () => {
  const { folder, project } = freshProject();
  fs.writeFileSync(path.join(folder, "a.txt"), "mine");
  const send = async (name: string, dir = "") => {
    const form = new FormData();
    form.set("project", project.id);
    if (dir) form.set("dir", dir);
    form.append("files", new File(["dropped"], name));
    return importRoute(new Request("http://127.0.0.1:3847/api/projects/import", { method: "POST", headers: { host: headers.host }, body: form }));
  };
  const first = await (await send("a.txt")).json();
  assert.deepEqual(first.added, ["a (2).txt"]);
  assert.equal(fs.readFileSync(path.join(folder, "a.txt"), "utf8"), "mine");
  assert.equal((await send("../evil.txt")).status, 200);
  assert.ok(!fs.existsSync(path.join(path.dirname(folder), "evil.txt")));
  assert.equal((await send("x.txt", "../up")).status, 400);
});

test("preview returns text, flags binary files, and refuses a path outside the project", async () => {
  const { folder, project } = freshProject();
  fs.writeFileSync(path.join(folder, "r.md"), "# Hi");
  fs.writeFileSync(path.join(folder, "blob.bin"), Buffer.from([1, 0, 2]));
  fs.writeFileSync(path.join(folder, "p.png"), "x");
  const get = (file: string) =>
    previewRoute(new Request(`http://127.0.0.1:3847/api/projects/files?project=${project.id}&file=${encodeURIComponent(file)}`));
  assert.deepEqual(await (await get("r.md")).json(), { kind: "text", text: "# Hi", truncated: false, markdown: true });
  assert.equal((await (await get("blob.bin")).json()).kind, "none");
  assert.equal((await (await get("p.png")).json()).kind, "image");
  assert.equal((await get("../x")).status, 400);
});

test("Open refuses programs but still reports their path", async () => {
  const { folder, project } = freshProject();
  fs.writeFileSync(path.join(folder, "run.sh"), "echo hi");
  const refused = await revealRoute(post("/api/projects/reveal", { project: project.id, file: "run.sh", open: "app" }));
  assert.equal(refused.status, 400);
  const info = await (await revealRoute(post("/api/projects/reveal", { project: project.id, file: "run.sh" }))).json();
  assert.equal(info.program, true);
});

test("notes can be renamed and deleted, and their windows follow", async () => {
  process.env.HOST_VAULT = fs.mkdtempSync(path.join(os.tmpdir(), "notes-vault-"));
  resetVault();
  writeText("notes/a.md", "# First\n\nbody");
  writeText("notes/b.md", "no heading");
  const canvas = readCanvas("workspace");
  canvas.nodes.push({ id: "n1", kind: "note", title: "First", x: 0, y: 0, w: 300, h: 200, z: 1, notePath: "notes/a.md" });
  writeJson(`canvases/${canvas.id}.json`, canvas);
  const call = (route: typeof renameNoteRoute, method: string, body: object) =>
    route(new Request("http://127.0.0.1:3847/api/notes", { method, headers, body: JSON.stringify(body) }));

  assert.equal((await call(renameNoteRoute, "PATCH", { path: "notes/a.md", title: "Second" })).status, 200);
  assert.equal(listNotes().find((note) => note.path === "notes/a.md")?.title, "Second");
  assert.equal(readCanvas("workspace").nodes.find((node) => node.id === "n1")?.title, "Second");
  assert.equal((await call(renameNoteRoute, "PATCH", { path: "notes/b.md", title: "Named" })).status, 200);
  assert.equal(listNotes().find((note) => note.path === "notes/b.md")?.body, "# Named\n\nno heading");
  assert.equal((await call(renameNoteRoute, "PATCH", { path: "notes/a.md", title: " " })).status, 400);
  assert.equal((await call(renameNoteRoute, "PATCH", { path: "../settings.json", title: "x" })).status, 400);

  assert.equal((await call(deleteNoteRoute, "DELETE", { path: "notes/a.md" })).status, 200);
  assert.ok(!fs.existsSync(path.join(process.env.HOST_VAULT, "notes", "a.md")));
  assert.equal(readCanvas("workspace").nodes.some((node) => node.id === "n1"), false);
});

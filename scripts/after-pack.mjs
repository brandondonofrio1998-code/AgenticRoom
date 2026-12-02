import fs from "node:fs";
import path from "node:path";

// electron-builder never copies node_modules folders found inside extraResources.
const skip = new Set(["@img", "sharp", "typescript"]);
const buildOnly = [
  "next/dist/compiled/amphtml-validator",
  "next/dist/compiled/babel",
  "next/dist/compiled/babel-packages",
  "next/dist/compiled/next-devtools",
];
const windowsOnlyForWebGpu = ["dxcompiler.dll", "dxil.dll"];

export default async function afterPack(context) {
  const resources =
    context.electronPlatformName === "darwin"
      ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents", "Resources")
      : path.join(context.appOutDir, "resources");
  const from = path.join(context.packager.projectDir, ".next", "standalone", "node_modules");
  const to = path.join(resources, "standalone", "node_modules");
  if (!fs.existsSync(from)) throw new Error("Run next build first: .next/standalone/node_modules is missing.");
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, {
    recursive: true,
    dereference: true,
    filter: (source) => !skip.has(path.relative(from, source).split(path.sep)[0]),
  });
  for (const dir of buildOnly) fs.rmSync(path.join(to, dir), { recursive: true, force: true });
  if (context.electronPlatformName === "win32") {
    for (const file of windowsOnlyForWebGpu) fs.rmSync(path.join(context.appOutDir, file), { force: true });
  }
}

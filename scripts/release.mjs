import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const { owner, repo } = pkg.build.publish[0];
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
const version = pkg.version;
const tag = `v${version}`;
const notesFile = process.argv[2];

if (!token) {
  console.error("Set GH_TOKEN to a GitHub token that can write releases.");
  process.exit(1);
}

const assets = [
  `AgenticRoom-Setup-${version}.exe`,
  "latest.yml",
  `AgenticRoom-${version}-mac-apple-silicon.dmg`,
  `AgenticRoom-${version}-mac-intel.dmg`,
].map((name) => path.join(root, "dist", name));

// Linux: AppImage, deb, rpm, pacman and tar.gz for x64 and arm64, plus the files AppImages update from.
// Each format names its own CPU (amd64, x86_64, aarch64...), so the files are found by prefix.
const linuxPackages = fs
  .readdirSync(path.join(root, "dist"))
  .filter((name) => name.startsWith(`AgenticRoom-${version}-linux-`) && /\.(AppImage|deb|rpm|pacman|tar\.gz)$/.test(name));
if (linuxPackages.length < 10) {
  console.error(`Expected 10 Linux packages (5 formats x 2 CPUs), found ${linuxPackages.length}.`);
  process.exit(1);
}
assets.push(...[...linuxPackages, "latest-linux.yml", "latest-linux-arm64.yml"].map((name) => path.join(root, "dist", name)));

const missing = assets.filter((file) => !fs.existsSync(file));
if (missing.length) {
  console.error(`Run npm run pack:desktop first. Missing:\n${missing.join("\n")}`);
  process.exit(1);
}

const api = `https://api.github.com/repos/${owner}/${repo}`;
const headers = {
  Authorization: `Bearer ${token}`,
  Accept: "application/vnd.github+json",
  "User-Agent": "AgenticRoom release",
};

async function call(url, init = {}) {
  const response = await fetch(url, { ...init, headers: { ...headers, ...init.headers } });
  if (!response.ok && response.status !== 404) {
    throw new Error(`${init.method || "GET"} ${url} answered ${response.status}: ${await response.text()}`);
  }
  return response;
}

const existing = await call(`${api}/releases/tags/${tag}`);
if (existing.status !== 404) {
  console.error(`Release ${tag} already exists. Bump "version" in package.json and lib/version.ts first.`);
  process.exit(1);
}

const body = notesFile ? fs.readFileSync(notesFile, "utf8") : `AgenticRoom ${version}`;
const created = await call(`${api}/releases`, {
  method: "POST",
  body: JSON.stringify({
    tag_name: tag,
    name: `AgenticRoom ${version}`,
    body,
    draft: true,
    ...(process.env.RELEASE_TARGET ? { target_commitish: process.env.RELEASE_TARGET } : {}),
  }),
});
const release = await created.json();

for (const file of assets) {
  const name = path.basename(file);
  const upload = release.upload_url.replace(/\{.*\}$/, `?name=${encodeURIComponent(name)}`);
  await call(upload, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream", "Content-Length": String(fs.statSync(file).size) },
    body: fs.readFileSync(file),
  });
  console.log(`Uploaded ${name}`);
}

const published = await call(`${api}/releases/${release.id}`, { method: "PATCH", body: JSON.stringify({ draft: false }) });
console.log(`Published ${(await published.json()).html_url}`);

import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installFixedVersion, startUpdates } from "./updates.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const devUrl = process.env.HOST_URL || "";
let serverProcess = null;
let serverUrl = devUrl || "http://127.0.0.1:3847";

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

function waitFor(url) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const attempt = () => {
      const request = http.get(url, (response) => {
        response.resume();
        resolve();
      });
      request.on("error", () => {
        if (Date.now() - started > 20000) reject(new Error("AgenticRoom did not open its window in time."));
        else setTimeout(attempt, 200);
      });
    };
    attempt();
  });
}

// The window's layout and open windows live in the page's localStorage, which belongs to one
// origin, port included. A random port each launch would forget them every time, so ask for the
// same port first and only fall back to a free one when something else is using it.
const PREFERRED_PORT = 47831;

async function stablePort() {
  const free = await new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(PREFERRED_PORT, "127.0.0.1", () => probe.close(() => resolve(true)));
  });
  return free ? PREFERRED_PORT : freePort();
}

async function startPackagedServer() {
  const root = path.join(process.resourcesPath, "standalone");
  const serverJs = path.join(root, "server.js");
  if (!fs.existsSync(serverJs)) throw new Error("The packaged server is missing.");
  const port = await stablePort();
  const vault = path.join(app.getPath("userData"), "vault");
  fs.mkdirSync(vault, { recursive: true });
  const logPath = path.join(app.getPath("userData"), "server.log");
  const log = fs.createWriteStream(logPath, { flags: "a" });
  serverProcess = spawn(process.execPath, [serverJs], {
    cwd: root,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      NODE_ENV: "production",
      HOSTNAME: "127.0.0.1",
      HOST_DESKTOP: "1",
      HOST_NODE_DIR: path.join(process.resourcesPath, "node"),
      PORT: String(port),
      HOST_VAULT: vault,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let lastError = "";
  serverProcess.stdout?.pipe(log);
  serverProcess.stderr?.pipe(log);
  serverProcess.stderr?.on("data", (chunk) => {
    lastError = `${lastError}${chunk}`.slice(-4000);
  });
  const exited = new Promise((_, reject) => {
    serverProcess.on("exit", (code) => {
      serverProcess = null;
      const reason = lastError.match(/^Error: .+$/m)?.[0] || `The local server exited (${code}).`;
      reject(new Error(`${reason}\n\nDetails are in ${logPath}.`));
    });
  });
  serverUrl = `http://127.0.0.1:${port}`;
  await Promise.race([waitFor(serverUrl), exited]);
  exited.catch((error) => desktopLog(`server stopped: ${error.message}`));
}

// Light, dark or system, and the page's background color. The page reports both whenever they
// change; they are kept in the user data folder so the next launch opens with the right frame
// and window color, before any page has painted (no white flash).
const appearanceFile = () => path.join(app.getPath("userData"), "appearance.json");
const MODES = ["system", "light", "dark"];
function readAppearance() {
  try {
    const saved = JSON.parse(fs.readFileSync(appearanceFile(), "utf8"));
    if (MODES.includes(saved.mode) && /^#[0-9a-f]{6}$/i.test(saved.background)) return saved;
  } catch {
    // First launch, or a damaged file: use the defaults.
  }
  return { mode: "system", background: "#07140f" };
}
function applyAppearance({ mode, background }) {
  nativeTheme.themeSource = mode;
  for (const window of BrowserWindow.getAllWindows()) window.setBackgroundColor(background);
}

function createWindow() {
  const appearance = readAppearance();
  nativeTheme.themeSource = appearance.mode;
  const window = new BrowserWindow({
    width: 1280,
    height: 840,
    title: "AgenticRoom",
    backgroundColor: appearance.background,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  window.loadURL(serverUrl);
  return window;
}

ipcMain.handle("agenticroom:set-appearance", (event, appearance) => {
  if (!(event.senderFrame?.url || "").startsWith(serverUrl)) return false;
  const mode = appearance?.mode;
  const background = appearance?.background;
  if (!MODES.includes(mode) || typeof background !== "string" || !/^#[0-9a-f]{6}$/i.test(background)) return false;
  applyAppearance({ mode, background });
  try {
    fs.writeFileSync(appearanceFile(), JSON.stringify({ mode, background }));
  } catch {
    // Not saving only costs a flash of the default color on the next launch.
  }
  return true;
});

// The page asks for a folder; only a page served by this app's own server may ask.
ipcMain.handle("agenticroom:choose-folder", async (event) => {
  const sender = event.senderFrame?.url || "";
  if (!sender.startsWith(serverUrl)) return null;
  const owner = BrowserWindow.fromWebContents(event.sender) || undefined;
  const result = await dialog.showOpenDialog(owner, {
    title: "Choose a project folder",
    buttonLabel: "Use this folder",
    properties: ["openDirectory", "createDirectory"],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

// The page asks to show a file or folder in Finder or Explorer; only this app's own pages may ask.
ipcMain.handle("agenticroom:show-in-folder", async (event, fullPath) => {
  const sender = event.senderFrame?.url || "";
  if (!sender.startsWith(serverUrl)) return false;
  if (typeof fullPath !== "string" || !path.isAbsolute(fullPath) || fullPath.includes("\0")) return false;
  try {
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) return (await shell.openPath(fullPath)) === "";
    shell.showItemInFolder(fullPath);
    return true;
  } catch {
    return false;
  }
});

// Files that run as programs are never launched from the app; the page can only show them in their folder.
const PROGRAM_TYPES = new Set([
  ".exe", ".msi", ".bat", ".cmd", ".com", ".scr", ".ps1", ".psm1", ".vbs", ".vbe", ".wsf", ".lnk", ".reg", ".cpl", ".hta",
  ".app", ".command", ".sh", ".bash", ".zsh", ".pkg", ".dmg", ".jar", ".desktop", ".appimage", ".run", ".workflow", ".terminal",
]);

ipcMain.handle("agenticroom:open-file", async (event, fullPath) => {
  const sender = event.senderFrame?.url || "";
  if (!sender.startsWith(serverUrl)) return false;
  if (typeof fullPath !== "string" || !path.isAbsolute(fullPath) || fullPath.includes("\0")) return false;
  try {
    const stat = fs.statSync(fullPath);
    if (!stat.isDirectory() && PROGRAM_TYPES.has(path.extname(fullPath).toLowerCase())) return false;
    return (await shell.openPath(fullPath)) === "";
  } catch {
    return false;
  }
});

function desktopLog(line) {
  try {
    fs.appendFileSync(path.join(app.getPath("userData"), "desktop.log"), `${new Date().toISOString()} ${line}\n`);
  } catch {
    // Logging must never stop the app.
  }
}

function stopServer() {
  if (!serverProcess || serverProcess.killed) return;
  serverProcess.kill();
  serverProcess = null;
}

const single = app.requestSingleInstanceLock();
if (!single) app.quit();

app.on("second-instance", () => {
  const open = BrowserWindow.getAllWindows()[0];
  if (open) {
    if (open.isMinimized()) open.restore();
    open.focus();
  }
});

app.whenReady().then(async () => {
  try {
    if (app.isPackaged) await startPackagedServer();
    createWindow();
    startUpdates(() => BrowserWindow.getAllWindows()[0], desktopLog);
  } catch (error) {
    stopServer();
    const message = error instanceof Error ? error.message : "The desktop window failed.";
    desktopLog(`could not start: ${message}`);
    if (await installFixedVersion(desktopLog)) return;
    await dialog.showMessageBox({ type: "error", title: "AgenticRoom could not start", message: "AgenticRoom could not start", detail: message });
    app.quit();
  }
});

app.on("before-quit", stopServer);
app.on("window-all-closed", () => {
  // On a Mac the app stays in the Dock after its last window closes, so the server has to stay up too.
  // Quitting (before-quit) stops it.
  if (process.platform !== "darwin") {
    stopServer();
    app.quit();
  }
});
app.on("activate", async () => {
  if (BrowserWindow.getAllWindows().length > 0) return;
  try {
    // Start the server again if it died while the app sat in the Dock.
    if (app.isPackaged && !serverProcess) await startPackagedServer();
    createWindow();
  } catch (error) {
    desktopLog(`could not reopen: ${error instanceof Error ? error.message : error}`);
  }
});

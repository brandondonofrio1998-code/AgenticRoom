import { app, dialog, shell } from "electron";
import updater from "electron-updater";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { freeName, newer, pickDmg } from "./update-check.mjs";

const REPO = "brandondonofrio1998-code/AgenticRoom";
const SIX_HOURS = 6 * 60 * 60 * 1000;

function startSelfUpdates(getWindow, log) {
  const { autoUpdater } = updater;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("error", (error) => log(`update error: ${error?.message || error}`));
  autoUpdater.on("update-downloaded", async (info) => {
    const { response } = await dialog.showMessageBox(getWindow(), {
      type: "info",
      buttons: ["Restart now", "Later"],
      defaultId: 0,
      cancelId: 1,
      title: "Update AgenticRoom",
      message: `AgenticRoom ${info.version} is ready.`,
      detail: "Restart to finish. If you choose Later, it installs the next time you quit.",
    });
    if (response === 0) autoUpdater.quitAndInstall();
  });
  const check = () => autoUpdater.checkForUpdates().catch((error) => log(`update check failed: ${error.message}`));
  check();
  setInterval(check, SIX_HOURS);
}

// Unsigned Mac apps cannot replace themselves. The Mac build tells you a new version is out, downloads the
// right disk image to Downloads, and opens it, so the only step left is dragging the app into Applications.
async function downloadDmg(asset, getWindow) {
  const dir = app.getPath("downloads");
  const file = path.join(dir, freeName(asset.name, (name) => fs.existsSync(path.join(dir, name))));
  const partial = `${file}.part`;
  const response = await fetch(asset.browser_download_url, { headers: { "User-Agent": "AgenticRoom" } });
  if (!response.ok || !response.body) throw new Error(`download answered ${response.status}`);
  const total = Number(response.headers.get("content-length")) || asset.size || 0;
  let received = 0;
  const source = Readable.fromWeb(response.body);
  source.on("data", (chunk) => {
    received += chunk.length;
    const win = getWindow();
    if (win && total) win.setProgressBar(Math.min(received / total, 0.99));
  });
  try {
    await pipeline(source, fs.createWriteStream(partial));
    fs.renameSync(partial, file);
  } catch (error) {
    fs.rmSync(partial, { force: true });
    throw error;
  } finally {
    getWindow()?.setProgressBar(-1);
  }
  return file;
}

function startMacUpdates(getWindow, log) {
  let offered = "";
  let busy = false;
  const check = async () => {
    if (busy) return;
    busy = true;
    try {
      const response = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "AgenticRoom" },
      });
      if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
      const release = await response.json();
      const latest = String(release.tag_name || "").replace(/^v/, "");
      if (!latest || latest === offered || !newer(latest, app.getVersion())) return;
      offered = latest;
      const asset = pickDmg(release, process.arch);
      const { response: choice } = await dialog.showMessageBox(getWindow(), {
        type: "info",
        buttons: [asset ? "Download and open" : "Open download page", "Later"],
        defaultId: 0,
        cancelId: 1,
        title: "Update AgenticRoom",
        message: `AgenticRoom ${latest} is available.`,
        detail: asset
          ? "AgenticRoom downloads it to your Downloads folder and opens it. Then drag AgenticRoom into Applications and choose Replace. Your files stay where they are."
          : "Open the release page to download it.",
      });
      if (choice !== 0) {
        offered = "";
        return;
      }
      if (!asset) {
        await shell.openExternal(release.html_url);
        return;
      }
      try {
        const file = await downloadDmg(asset, getWindow);
        const failure = await shell.openPath(file);
        if (failure) throw new Error(failure);
        shell.showItemInFolder(file);
      } catch (error) {
        log(`update download failed: ${error.message}`);
        await dialog.showMessageBox(getWindow(), {
          type: "warning",
          title: "Update AgenticRoom",
          message: "The download did not finish.",
          detail: "It opens in your browser instead.",
        });
        await shell.openExternal(asset.browser_download_url);
      }
    } catch (error) {
      log(`update check failed: ${error.message}`);
    } finally {
      busy = false;
    }
  };
  check();
  setInterval(check, SIX_HOURS);
}

function startLinuxNotice(getWindow, log) {
  let offered = "";
  const check = async () => {
    try {
      const response = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "AgenticRoom" },
      });
      if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
      const release = await response.json();
      const latest = String(release.tag_name || "").replace(/^v/, "");
      if (!latest || latest === offered || !newer(latest, app.getVersion())) return;
      offered = latest;
      const { response: choice } = await dialog.showMessageBox(getWindow(), {
        type: "info",
        buttons: ["Open download page", "Later"],
        defaultId: 0,
        cancelId: 1,
        title: "Update AgenticRoom",
        message: `AgenticRoom ${latest} is available.`,
        detail: "Download the package for your system (deb, rpm, pacman, AppImage or tar.gz) and install it over this one. Your files stay where they are.",
      });
      if (choice === 0) await shell.openExternal(release.html_url);
      else offered = "";
    } catch (error) {
      log(`update check failed: ${error.message}`);
    }
  };
  check();
  setInterval(check, SIX_HOURS);
}

// A copy that cannot start still checks for a newer release, so a broken version can repair itself.
export async function installFixedVersion(log) {
  if (!app.isPackaged || process.platform !== "win32") return false;
  const { autoUpdater } = updater;
  try {
    const result = await autoUpdater.checkForUpdates();
    if (!result?.isUpdateAvailable || !result.downloadPromise) return false;
    await dialog.showMessageBox({
      type: "info",
      title: "Update AgenticRoom",
      message: `AgenticRoom could not start, and version ${result.updateInfo.version} is available.`,
      detail: "Choose OK to download it. AgenticRoom restarts when the download finishes.",
    });
    await result.downloadPromise;
    autoUpdater.quitAndInstall(false, true);
    return true;
  } catch (error) {
    log(`repair update failed: ${error.message}`);
    return false;
  }
}

export function startUpdates(getWindow, log) {
  if (!app.isPackaged) return;
  if (process.platform === "win32") startSelfUpdates(getWindow, log);
  // An AppImage can replace itself. A deb, rpm, pacman or tar.gz install belongs to the system or to
  // the person, so those only get told about the new release and where to download it.
  else if (process.platform === "linux" && process.env.APPIMAGE) startSelfUpdates(getWindow, log);
  else if (process.platform === "linux") startLinuxNotice(getWindow, log);
  else if (process.platform === "darwin") startMacUpdates(getWindow, log);
}

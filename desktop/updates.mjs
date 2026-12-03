import { app, dialog, shell } from "electron";
import updater from "electron-updater";

const REPO = "brandondonofrio1998-code/AgenticRoom";
const SIX_HOURS = 6 * 60 * 60 * 1000;

function newer(latest, current) {
  const a = latest.split(".").map(Number);
  const b = current.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

function startWindowsUpdates(getWindow, log) {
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

// Unsigned Mac apps cannot replace themselves, so the Mac build offers the new disk image instead.
function startMacUpdates(getWindow, log) {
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
      const flavor = process.arch === "arm64" ? "mac-apple-silicon" : "mac-intel";
      const asset = (release.assets || []).find((item) => item.name.includes(flavor) && item.name.endsWith(".dmg"));
      const { response: choice } = await dialog.showMessageBox(getWindow(), {
        type: "info",
        buttons: ["Download", "Later"],
        defaultId: 0,
        cancelId: 1,
        title: "Update AgenticRoom",
        message: `AgenticRoom ${latest} is available.`,
        detail:
          "Open the disk image, then drag AgenticRoom into Applications and replace the old copy. If macOS blocks the new copy, use Open Anyway in System Settings > Privacy & Security. Your files stay where they are.",
      });
      if (choice === 0) await shell.openExternal(asset?.browser_download_url || release.html_url);
    } catch (error) {
      log(`update check failed: ${error.message}`);
    }
  };
  check();
  setInterval(check, SIX_HOURS);
}

export function startUpdates(getWindow, log) {
  if (!app.isPackaged) return;
  if (process.platform === "win32") startWindowsUpdates(getWindow, log);
  else if (process.platform === "darwin") startMacUpdates(getWindow, log);
}

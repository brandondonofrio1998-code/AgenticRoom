import { app, BrowserWindow, dialog } from "electron";

const startUrl = process.env.HOST_URL || "http://127.0.0.1:3847";

function createWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 840,
    title: "Host",
    backgroundColor: "#efe8dc",
    autoHideMenuBar: true,
  });
  window.loadURL(startUrl);
  return window;
}

app.whenReady().then(async () => {
  const window = createWindow();
  try {
    const response = await fetch(new URL("/api/updates", startUrl));
    const update = await response.json();
    if (update.state === "available") {
      await dialog.showMessageBox(window, {
        type: "info",
        title: "Update Host",
        message: `Version ${update.latest} is listed in the update feed.`,
        detail: update.notes || "Open Updates in Host to read the notes.",
      });
    }
  } catch {
    // The local server may still be starting. The in-app check remains available.
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

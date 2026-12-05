// Runs in the AgenticRoom window before the page loads. It exposes one small, fixed API to
// the page; the page never gets Node or Electron itself.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- a sandboxed preload must be CommonJS.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("agenticroom", {
  desktop: true,
  platform: process.platform,
  /** Opens the system folder dialog. Resolves to the chosen folder's full path, or null. */
  chooseFolder: () => ipcRenderer.invoke("agenticroom:choose-folder"),
  /** Shows a file in Finder or Explorer (selected), or opens a folder. Resolves to true when it worked. */
  showInFolder: (fullPath) => ipcRenderer.invoke("agenticroom:show-in-folder", fullPath),
});

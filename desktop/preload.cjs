// Runs in the AgenticRoom window before the page loads. It exposes one small, fixed API to
// the page; the page never gets Node or Electron itself.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- a sandboxed preload must be CommonJS.
const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("agenticroom", {
  desktop: true,
  platform: process.platform,
  /** Opens the system folder dialog. Resolves to the chosen folder's full path, or null. */
  chooseFolder: () => ipcRenderer.invoke("agenticroom:choose-folder"),
  /** Shows a file in Finder or Explorer (selected), or opens a folder. Resolves to true when it worked. */
  showInFolder: (fullPath) => ipcRenderer.invoke("agenticroom:show-in-folder", fullPath),
  /** Opens a file in the app the system picks for it. Programs are refused. Resolves to true when it worked. */
  openFile: (fullPath) => ipcRenderer.invoke("agenticroom:open-file", fullPath),
  /** Tells the shell the color mode (system, light or dark) and the page's background (#rrggbb). */
  setAppearance: (appearance) => ipcRenderer.invoke("agenticroom:set-appearance", appearance),
  /** Full path of a file or folder the person dropped on the window, or "" when there is none. */
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || "";
    } catch {
      return "";
    }
  },
});

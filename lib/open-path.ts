import { spawn } from "node:child_process";
import { dirname } from "node:path";

function launch(command: string, args: string[]): void {
  const child = spawn(command, args, { stdio: "ignore", detached: true });
  child.on("error", () => undefined);
  child.unref();
}

/** Shows a file selected in the system file manager, or opens a folder. Used when the app runs in a browser on this computer. */
export function openInFileManager(target: string, folder: boolean): void {
  if (process.platform === "darwin") launch("open", folder ? [target] : ["-R", target]);
  else if (process.platform === "win32") launch("explorer.exe", folder ? [target] : [`/select,${target}`]);
  else launch("xdg-open", [folder ? target : dirname(target)]);
}

export function openInDefaultApp(target: string): void {
  if (process.platform === "darwin") launch("open", [target]);
  else if (process.platform === "win32") launch("explorer.exe", [target]);
  else launch("xdg-open", [target]);
}

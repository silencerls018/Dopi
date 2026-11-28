import { app } from "electron";
import type { BrowserWindow } from "electron";
import path from "node:path";
import { materializeWindowIcon } from "./appIcon";

type ToolWindow = "cthink" | "comfyui" | "drama-library";

/** Apply before showing: each tool has its own taskbar group and native icon. */
export function applyToolWindowIdentity(window: BrowserWindow, tool: ToolWindow): void {
  // A renderer popup must be a top-level window, without native owner stacking.
  // Its renderer/opener lifetime remains unchanged so project state stays valid.
  window.setParentWindow(null);
  // macOS provides one Dock identity per app; these native methods are Win/Linux.
  if (process.platform === "darwin") return;
  const filename = `${tool}.${process.platform === "win32" ? "ico" : "png"}`;
  const icon = materializeWindowIcon(path.join(app.getAppPath(), "resources", "window-icons", filename), filename);
  window.setSkipTaskbar(false);
  window.setIcon(icon);
  if (process.platform === "win32") {
    window.setAppDetails({ appId: `com.oxlyc.${tool}`, appIconPath: icon, appIconIndex: 0 });
  }
}

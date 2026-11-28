import type { BrowserWindowConstructorOptions } from "electron";

export function cthinkWindowOptions(url: string, frameName: string): BrowserWindowConstructorOptions | null {
  if (url !== "about:blank" || !frameName.startsWith("oxlyc-cthink-")) return null;
  return {
    show: false,
    skipTaskbar: false,
    title: "C-Think AI",
    width: 1440,
    height: 900,
    minWidth: 1040,
    minHeight: 640,
    frame: true,
    autoHideMenuBar: true,
    backgroundColor: "#050807",
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false },
  };
}

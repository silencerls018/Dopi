import path from "node:path";
import type { AppDetailsOptions } from "electron";

function quoteWindowsArgument(value: string): string {
  return `"${value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

export function windowsAppDetails(options: {
  appPath: string;
  executablePath: string;
  packaged: boolean;
  canvasEdition: boolean;
  iconPath?: string;
}): AppDetailsOptions {
  // In a source checkout the host is electron.exe, which needs the app path
  // to relaunch OXLYC. A packaged executable already knows its own app path.
  const command = [options.executablePath, ...(options.packaged ? [] : [options.appPath])]
    .map(quoteWindowsArgument).join(" ");
  return {
    appId: options.canvasEdition ? "com.oxlyc.canvas" : "com.oxlyc.app",
    // Windows reads this resource itself, so a packaged icon must come from
    // the executable rather than a virtual path inside app.asar.
    appIconPath: options.packaged ? options.executablePath : options.iconPath || path.join(options.appPath, "build", "icon.ico"),
    appIconIndex: 0,
    relaunchCommand: command,
    relaunchDisplayName: options.canvasEdition ? "Dopi Canvas" : "Dopi",
  };
}

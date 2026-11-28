import path from "node:path";
import { describe, expect, it } from "vitest";
import { windowsAppDetails } from "./windowsAppDetails";

describe("Windows taskbar identity", () => {
  it.each([
    "C:/Users/test/AppData/Roaming/OXLYC/icons/oxlyc.ico",
    "C:/app/resources/app.asar/build/icon.ico",
  ])("uses the packaged executable icon instead of %s", (iconPath) => {
    const details = windowsAppDetails({ appPath: "C:/app/resources/app.asar", executablePath: "C:/app/oxlyc.exe", packaged: true, canvasEdition: false, iconPath });
    expect(details.appIconPath).toBe("C:/app/oxlyc.exe");
    expect(details.appId).toBe("com.oxlyc.app");
    expect(details.appIconIndex).toBe(0);
  });
  it("preserves the durable shell icon for development Electron", () => {
    const iconPath = "C:/Users/test/AppData/Roaming/OXLYC/icons/oxlyc.ico";
    const details = windowsAppDetails({ appPath: "C:/app", executablePath: "C:/Electron/electron.exe", packaged: false, canvasEdition: false, iconPath });
    expect(details.appIconPath).toBe(iconPath);
  });
  it("relaunches the app rather than the bare Electron host, with quoted paths", () => {
    const appPath = "C:\\AI Projects\\创作\\oxlyc";
    const details = windowsAppDetails({ appPath, executablePath: "C:\\Program Files\\Electron\\electron.exe", packaged: false, canvasEdition: false });
    expect(details).toEqual({
      appId: "com.oxlyc.app", appIconPath: path.join(appPath, "build", "icon.ico"), appIconIndex: 0,
      relaunchCommand: '"C:\\Program Files\\Electron\\electron.exe" "C:\\AI Projects\\创作\\oxlyc"',
      relaunchDisplayName: "Dopi",
    });
  });

  it("launches a packaged app without an app.asar argument", () => {
    const details = windowsAppDetails({ appPath: "C:\\Oxlyc\\resources\\app.asar", executablePath: "C:\\Oxlyc\\oxlyc.exe", packaged: true, canvasEdition: false });
    expect(details.relaunchCommand).toBe('"C:\\Oxlyc\\oxlyc.exe"');
    expect(details.appIconPath).toBe("C:\\Oxlyc\\oxlyc.exe");
    expect(details.relaunchDisplayName).toBe("Dopi");
  });

  it("keeps Canvas in its separate taskbar group", () => {
    const details = windowsAppDetails({ appPath: "C:\\Canvas\\", executablePath: "C:\\Canvas\\electron.exe", packaged: false, canvasEdition: true });
    expect(details.appId).toBe("com.oxlyc.canvas");
    expect(details.relaunchDisplayName).toBe("Dopi Canvas");
    expect(details.relaunchCommand).toBe('"C:\\Canvas\\electron.exe" "C:\\Canvas\\\\"');
  });
  it("preserves the packaged Canvas identity while using its own executable icon", () => {
    const details = windowsAppDetails({ appPath: "C:/Canvas/resources/app.asar", executablePath: "C:/Canvas/Canvas.exe", packaged: true, canvasEdition: true, iconPath: "C:/shared/icon.ico" });
    expect(details.appId).toBe("com.oxlyc.canvas");
    expect(details.appIconPath).toBe("C:/Canvas/Canvas.exe");
    expect(details.relaunchDisplayName).toBe("Dopi Canvas");
  });
});

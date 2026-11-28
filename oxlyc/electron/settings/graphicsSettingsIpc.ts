import { app, ipcMain } from "electron";

import { readGraphicsSettings, writeGraphicsSettings } from "./graphicsSettings";

function graphicsSettingsState() {
  const settings = readGraphicsSettings();
  const activeHardwareAccelerationEnabled = !app.commandLine.hasSwitch("disable-gpu") &&
    process.env.OXLYC_DISABLE_HARDWARE_ACCELERATION !== "1";
  return { ...settings, activeHardwareAccelerationEnabled,
    restartRequired: settings.hardwareAccelerationEnabled !== activeHardwareAccelerationEnabled };
}

export function registerGraphicsSettingsIpc(): void {
  ipcMain.handle("oxlyc:settings:graphics-get", async () => graphicsSettingsState());
  ipcMain.handle("oxlyc:settings:graphics-set", async (_event, payload: unknown) => {
    writeGraphicsSettings(payload);
    return graphicsSettingsState();
  });
}

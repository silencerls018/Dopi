import { ipcMain } from "electron";

import {
  readCollaborationSettings,
  writeCollaborationSettings,
  type CollaborationSettings,
} from "./collaborationSettings";

export function registerCollaborationSettingsIpc(options: {
  onChanged?: (settings: CollaborationSettings) => void;
} = {}): void {
  ipcMain.handle("oxlyc:settings:collaboration-get", async () => readCollaborationSettings());
  ipcMain.handle("oxlyc:settings:collaboration-set", async (_event, payload: unknown) => {
    const settings = writeCollaborationSettings(payload);
    options.onChanged?.(settings);
    return settings;
  });
}

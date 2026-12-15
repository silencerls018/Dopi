import { ipcMain } from "electron";

import {
  patchCollaborationSettings,
  readEditableCollaborationSettings,
  type CollaborationSettings,
} from "./collaborationSettings";

export function registerCollaborationSettingsIpc(options: {
  onChanged?: (settings: CollaborationSettings) => void;
} = {}): void {
  ipcMain.handle("oxlyc:settings:collaboration-get", async () => readEditableCollaborationSettings());
  ipcMain.handle("oxlyc:settings:collaboration-set", async (_event, payload: unknown) => {
    const { settings, changed } = patchCollaborationSettings(payload);
    if (changed) options.onChanged?.(settings);
    return settings;
  });
}

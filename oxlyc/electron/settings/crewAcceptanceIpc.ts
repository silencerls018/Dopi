import { ipcMain } from "electron";

import {
  getCrewAcceptanceState,
  writeCrewAcceptanceSettings,
  type CrewAcceptanceState,
} from "../kanban/crewAcceptance";

export function registerCrewAcceptanceIpc(): void {
  ipcMain.handle("oxlyc:settings:crew-acceptance-get", async (): Promise<CrewAcceptanceState> => {
    return getCrewAcceptanceState();
  });
  ipcMain.handle("oxlyc:settings:crew-acceptance-set", async (_event, payload: unknown): Promise<CrewAcceptanceState> => {
    writeCrewAcceptanceSettings(payload);
    return getCrewAcceptanceState();
  });
}
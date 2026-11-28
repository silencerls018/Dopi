import { ipcMain } from "electron";
import { readNotificationSettings, writeNotificationSettings } from "./notificationSettings";
import type { NotificationSettings } from "./notificationSettingsContract";

type NotificationSettingsStore = {
  read: () => NotificationSettings;
  write: (value: unknown) => NotificationSettings;
};

export function registerNotificationSettingsIpc(
  store: NotificationSettingsStore = { read: readNotificationSettings, write: writeNotificationSettings },
): void {
  ipcMain.handle("oxlyc:settings:notifications-get", async () => store.read());
  ipcMain.handle("oxlyc:settings:notifications-set", async (_event, payload: unknown) => store.write(payload));
}

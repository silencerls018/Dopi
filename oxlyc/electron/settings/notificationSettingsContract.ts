export type NotificationSettings = {
  systemNotifications: boolean;
  notificationSound: boolean;
};

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  systemNotifications: true,
  notificationSound: true,
};

export function normalizeNotificationSettings(value: unknown): NotificationSettings {
  const raw = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  return {
    systemNotifications: typeof raw.systemNotifications === "boolean" ? raw.systemNotifications : true,
    notificationSound: typeof raw.notificationSound === "boolean" ? raw.notificationSound : true,
  };
}

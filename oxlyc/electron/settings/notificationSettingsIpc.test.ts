import { beforeEach, describe, expect, it, vi } from "vitest";

const handlers = new Map<string, (...args: unknown[]) => unknown>();

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => handlers.set(channel, handler),
  },
}));

import { registerNotificationSettingsIpc } from "./notificationSettingsIpc";

describe("notification settings IPC", () => {
  beforeEach(() => handlers.clear());

  it("registers read and write handlers", () => {
    const store = { read: vi.fn(() => ({ systemNotifications: true, notificationSound: false })), write: vi.fn((value) => value) };
    registerNotificationSettingsIpc(store);
    expect([...handlers.keys()]).toEqual([
      "oxlyc:settings:notifications-get",
      "oxlyc:settings:notifications-set",
    ]);
  });

  it("returns the durable value produced by the settings store", async () => {
    const stored = { systemNotifications: false, notificationSound: true };
    const store = { read: vi.fn(() => stored), write: vi.fn(() => stored) };
    registerNotificationSettingsIpc(store);

    expect(await handlers.get("oxlyc:settings:notifications-get")?.({})).toEqual(stored);
    expect(await handlers.get("oxlyc:settings:notifications-set")?.({}, stored)).toEqual(stored);
    expect(store.write).toHaveBeenCalledWith(stored);
  });
});

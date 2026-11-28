import { beforeEach, describe, expect, it, vi } from "vitest";

const handlers = new Map<string, (...args: unknown[]) => unknown>();

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => handlers.set(channel, handler),
  },
}));

vi.mock("../kanban/crewAcceptance", () => ({
  getCrewAcceptanceState: vi.fn(() => ({ enabled: true, effectiveEnabled: true, envOverride: null })),
  writeCrewAcceptanceSettings: vi.fn((value: { enabled?: boolean }) => ({ enabled: value?.enabled !== false })),
}));

import { registerCrewAcceptanceIpc } from "./crewAcceptanceIpc";
import { getCrewAcceptanceState, writeCrewAcceptanceSettings } from "../kanban/crewAcceptance";

describe("crew acceptance IPC", () => {
  beforeEach(() => {
    handlers.clear();
    vi.mocked(getCrewAcceptanceState).mockClear();
    vi.mocked(writeCrewAcceptanceSettings).mockClear();
  });

  it("registers read and write handlers", () => {
    registerCrewAcceptanceIpc();
    expect([...handlers.keys()]).toEqual([
      "oxlyc:settings:crew-acceptance-get",
      "oxlyc:settings:crew-acceptance-set",
    ]);
  });

  it("get returns state and set writes then returns fresh state", async () => {
    registerCrewAcceptanceIpc();
    expect(await handlers.get("oxlyc:settings:crew-acceptance-get")?.({})).toEqual({
      enabled: true,
      effectiveEnabled: true,
      envOverride: null,
    });
    vi.mocked(getCrewAcceptanceState).mockReturnValueOnce({
      enabled: false,
      effectiveEnabled: false,
      envOverride: null,
    });
    expect(await handlers.get("oxlyc:settings:crew-acceptance-set")?.({}, { enabled: false })).toEqual({
      enabled: false,
      effectiveEnabled: false,
      envOverride: null,
    });
    expect(writeCrewAcceptanceSettings).toHaveBeenCalledWith({ enabled: false });
  });
});
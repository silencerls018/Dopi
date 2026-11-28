import { describe, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock("../ai/hermes/runtimeManager", () => ({ hermesRuntimeManager: {} }));
import { normalizeBoardApiRequest } from "./desktopBoardApi";

describe("official board API boundary", () => {
  it("preserves board selection and official PATCH task edits", () => {
    expect(
      normalizeBoardApiRequest({
        path: "/api/plugins/kanban/tasks/t_1?board=oxlyc-123",
        method: "PATCH",
        body: { status: "todo" },
      }),
    ).toEqual({ path: "/api/plugins/kanban/tasks/t_1?board=oxlyc-123", method: "PATCH", body: { status: "todo" } });
  });
  it.each([
    "/api/env",
    "https://example.com/api/plugins/kanban/tasks",
    "/api/plugins/kanban/../../../env",
    "/api/plugins/kanban/%2e%2e/env",
    "/api/plugins/kanban/..%2fenv",
  ])("rejects routes outside the board: %s", (path) => {
    expect(() => normalizeBoardApiRequest({ path })).toThrow();
  });
});

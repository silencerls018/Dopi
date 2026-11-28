import { describe, expect, it } from "vitest";
import { libtvCanvasBindingTestUtils as utils } from "./libtvCanvasBinding";

describe("LibTV account canvas binding", () => {
  it("uses active account id as the stable personal/team scope", () => {
    expect(utils.accountScopeFrom({ activeAccount: { accountId: 3974066 }, user: { id: 1 } })).toEqual({ key: "account:3974066" });
  });

  it("falls back to the logged-in user when the CLI omits activeAccount", () => {
    expect(utils.accountScopeFrom({ user: { uuid: "user-a" } })).toEqual({ key: "user:user-a" });
  });

  it("allocates the base name and then the first free numeric suffix", () => {
    expect(utils.nextCanvasName(new Set())).toBe("本地画布");
    expect(utils.nextCanvasName(new Set(["本地画布", "本地画布1", "本地画布3"]))).toBe("本地画布2");
  });

  it("reads current-scope canvases and ignores malformed rows", () => {
    expect(utils.canvasesFrom({ projectMetaList: [{ uuid: "canvas-a", name: "A" }, { name: "missing" }, null] })).toEqual([
      { uuid: "canvas-a", name: "A" },
    ]);
  });

  it("finds a created canvas UUID in nested CLI responses", () => {
    expect(utils.createdCanvasFrom({ data: { project: { projectUuid: "created-a", name: "本地画布" } } })).toEqual({
      uuid: "created-a",
      name: "本地画布",
    });
  });
});


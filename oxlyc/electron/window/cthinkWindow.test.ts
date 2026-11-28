import { describe, expect, it } from "vitest";
import { cthinkWindowOptions } from "./cthinkWindow";

describe("C-Think native window", () => {
  it("only allows the blank same-origin studio window, never remote documents", () => {
    expect(cthinkWindowOptions("https://example.com", "oxlyc-cthink-1")).toBeNull();
    expect(cthinkWindowOptions("about:blank", "_blank")).toBeNull();
    expect(cthinkWindowOptions("file:///C:/secret", "oxlyc-cthink-1")).toBeNull();
    expect(cthinkWindowOptions("about:blank", "oxlyc-cthink-1")).toMatchObject({
      frame: true,
      webPreferences: { nodeIntegration: false, contextIsolation: true },
    });
    expect(cthinkWindowOptions("about:blank", "oxlyc-cthink-1")).not.toHaveProperty("modal", true);
  });
});

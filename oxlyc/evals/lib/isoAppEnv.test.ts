import { describe, expect, test } from "vitest";
import { isolatedAppEnv } from "./isoApp.mjs";

describe("isolatedAppEnv", () => {
  test("always bypasses the desktop single-instance lock", () => {
    expect(isolatedAppEnv({ projectsDir: "/projects", settingsDir: "/settings", chromiumDir: "/chromium" }, {})).toMatchObject({
      OXLYC_E2E: "1",
      OXLYC_E2E_ALLOW_MULTI_INSTANCE: "1",
      OXLYC_PROJECTS_DIR: "/projects",
      OXLYC_SETTINGS_DIR: "/settings",
    });
  });
});

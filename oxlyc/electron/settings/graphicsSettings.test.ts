import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getPath: () => os.tmpdir() } }));

import { graphicsSettingsPath, readGraphicsSettings, writeGraphicsSettings } from "./graphicsSettings";

let settingsRoot = "";
const previousSettingsRoot = process.env.OXLYC_SETTINGS_DIR;

beforeEach(() => {
  settingsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-graphics-settings-"));
  process.env.OXLYC_SETTINGS_DIR = settingsRoot;
});

afterEach(() => {
  fs.rmSync(settingsRoot, { recursive: true, force: true });
  if (previousSettingsRoot === undefined) delete process.env.OXLYC_SETTINGS_DIR;
  else process.env.OXLYC_SETTINGS_DIR = previousSettingsRoot;
});

describe("graphics settings", () => {
  it("defaults on when settings are absent or malformed", () => {
    expect(readGraphicsSettings()).toEqual({ hardwareAccelerationEnabled: true });
    fs.writeFileSync(graphicsSettingsPath(), "{broken", "utf8");
    expect(readGraphicsSettings()).toEqual({ hardwareAccelerationEnabled: true });
    fs.writeFileSync(graphicsSettingsPath(), JSON.stringify({ hardwareAccelerationEnabled: "false" }), "utf8");
    expect(readGraphicsSettings()).toEqual({ hardwareAccelerationEnabled: true });
  });

  it("migrates the old switch position into the replacement setting", () => {
    fs.writeFileSync(graphicsSettingsPath(), JSON.stringify({ preferDiscreteGpu: false }), "utf8");
    expect(readGraphicsSettings()).toEqual({ hardwareAccelerationEnabled: false });
    fs.writeFileSync(graphicsSettingsPath(), JSON.stringify({ preferDiscreteGpu: true }), "utf8");
    expect(readGraphicsSettings()).toEqual({ hardwareAccelerationEnabled: true });
  });

  it("persists both enabled and disabled preferences", () => {
    expect(writeGraphicsSettings({ hardwareAccelerationEnabled: false })).toEqual({ hardwareAccelerationEnabled: false });
    expect(readGraphicsSettings()).toEqual({ hardwareAccelerationEnabled: false });
    expect(writeGraphicsSettings({ hardwareAccelerationEnabled: true })).toEqual({ hardwareAccelerationEnabled: true });
    expect(readGraphicsSettings()).toEqual({ hardwareAccelerationEnabled: true });
  });
});

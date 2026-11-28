import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  readCollaborationSettings,
  writeCollaborationSettings,
} from "./collaborationSettings";

let root = "";

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-collaboration-settings-"));
  process.env.OXLYC_SETTINGS_DIR = root;
});

afterEach(() => {
  delete process.env.OXLYC_SETTINGS_DIR;
  fs.rmSync(root, { recursive: true, force: true });
});

describe("collaboration settings", () => {
  it("defaults A2A to off", () => {
    expect(readCollaborationSettings()).toEqual({ a2aEnabled: false, sessionSearchEnabled: false });
  });

  it("persists only an explicit boolean true", () => {
    expect(writeCollaborationSettings({ a2aEnabled: true, sessionSearchEnabled: true })).toEqual({
      a2aEnabled: true,
      sessionSearchEnabled: true,
    });
    expect(readCollaborationSettings()).toEqual({ a2aEnabled: true, sessionSearchEnabled: true });
    expect(writeCollaborationSettings({ a2aEnabled: "true", sessionSearchEnabled: "true" })).toEqual({
      a2aEnabled: false,
      sessionSearchEnabled: false,
    });
  });
});

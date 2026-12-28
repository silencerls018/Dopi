import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getLocale: vi.fn(() => "zh-CN") },
  ipcMain: { on: vi.fn() },
}));

import { desktopT, setDesktopLocale } from "./i18n";
import { uiText } from './i18n/uiText';

afterEach(() => setDesktopLocale("zh-CN"));

describe("desktop i18n", () => {
  it("preserves paths that contain dollar replacement patterns in either language", () => {
    const path = 'D:/Test/$&/$1/{{other}}'
    for (const locale of ['zh-CN', 'en']) {
      setDesktopLocale(locale)
      expect(desktopT('workspace.protectedFolder', { path, other: 'ignored' })).toContain(path)
    }
  })

  it("keeps script-import and runtime messages synchronized in Chinese and English", () => {
    setDesktopLocale("zh-CN");
    expect(desktopT("scriptImport.title")).toBe("导入剧本");
    expect(desktopT("agent.hermesRetry")).toContain("正在重试");

    setDesktopLocale("en");
    expect(uiText('musicWorkspace')).toBe('Music workspace');
    expect(desktopT("scriptImport.title")).toBe("Import script");
    expect(desktopT("agent.hermesRetry")).toContain("retrying");
  });

  it("interpolates prompt-export diagnostics without dropping the raw detail", () => {
    setDesktopLocale("en");
    expect(desktopT("promptExport.projectResolveFailed", { message: "EACCES" })).toContain("EACCES");
  });
});

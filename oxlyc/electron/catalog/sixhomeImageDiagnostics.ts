// 6home **生图**链路的诊断落盘：<settingsRoot>/sixhome/last-run-image.json。
//
// 与视频侧的 last-run.json **分开两个文件**：两条链路各自覆盖写自己的现场，
// 排查时才能同时看到「视频那次提交发了什么」与「生图那次提交发了什么」，而不是互相冲掉。
// 写盘失败绝不能影响主流程——诊断是旁路，不是主路。
import fs from "node:fs";
import path from "node:path";
import { getSettingsRoot } from "../settings/settingsRoot";

export type SixhomeImageDiagnostics = Record<string, unknown>;

/** 诊断文件路径：<settingsRoot>/sixhome/last-run-image.json（每次覆盖写，只留最近一次）。 */
export function sixhomeImageDiagnosticsPath(): string {
  return path.join(getSettingsRoot(), "sixhome", "last-run-image.json");
}

/** 写一次生图提交的诊断现场。返回写入路径；失败返回 null（不抛）。 */
export function writeSixhomeImageDiagnostics(record: SixhomeImageDiagnostics): string | null {
  const file = sixhomeImageDiagnosticsPath();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...record }, null, 2), "utf8");
    return file;
  } catch {
    return null;
  }
}

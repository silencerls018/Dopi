// 6home 通道的**诊断落盘**：把一次提交的完整现场写进 <settingsRoot>/sixhome/last-run.json。
//
// 为什么落盘：失败发生在主进程里，UI 上只剩一句人话（「提交后没有找到新任务」），排查时无从
// 判断到底是「提交被上游拒了」还是「任务确实建了、但列表页没解析到」。落盘后可以直接读到：
//   - 提交响应体（status / finalUrl / 前 1200 字符）
//   - 提交前后两次列表页快照（status / finalUrl / 是否掉线 / 解析到几张卡 / HTML 长度 / 片段）
//   - 实际发出去的 modelKey / fileId / 各 wire 参数
// 写盘失败绝不能影响主流程——诊断是旁路，不是主路。
import fs from "node:fs";
import path from "node:path";
import { getSettingsRoot } from "../settings/settingsRoot";

export type SixhomeDiagnostics = Record<string, unknown>;

/** 诊断文件路径：<settingsRoot>/sixhome/last-run.json（每次覆盖写，只留最近一次）。 */
export function sixhomeDiagnosticsPath(): string {
  return path.join(getSettingsRoot(), "sixhome", "last-run.json");
}

/** 写一次提交的诊断现场。返回写入路径；失败返回 null（不抛）。 */
export function writeSixhomeDiagnostics(record: SixhomeDiagnostics): string | null {
  const file = sixhomeDiagnosticsPath();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...record }, null, 2), "utf8");
    return file;
  } catch {
    return null;
  }
}

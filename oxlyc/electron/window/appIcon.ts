import { app } from "electron";
import fs from "node:fs";
import path from "node:path";

// Windows shell cannot read resources inside app.asar. Keep an actual, stable
// file for both running windows and pinned taskbar entries across app updates.
export function appIconPath(): string {
  const filename = process.platform === "win32" ? "icon.ico" : "icon.png";
  const source = path.join(app.getAppPath(), "build", filename);
  return materializeWindowIcon(source, "oxlyc.ico");
}

export function materializeWindowIcon(source: string, filename: string): string {
  if (process.platform !== "win32") return source;
  const profile = process.env.OXLYC_ELECTRON_USER_DATA_DIR?.trim()
    || path.join(app.getPath("appData"), "OXLYC");
  const target = path.join(profile, "icons", filename);
  try {
    const bytes = fs.readFileSync(source);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (!fs.existsSync(target) || !fs.readFileSync(target).equals(bytes)) {
      fs.writeFileSync(`${target}.tmp-${process.pid}`, bytes);
      fs.renameSync(`${target}.tmp-${process.pid}`, target);
    }
    return target;
  } catch (error) {
    console.warn("[oxlyc:icon] Could not materialize shell icon", error);
    return source;
  }
}

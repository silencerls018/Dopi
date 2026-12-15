import { randomUUID } from "node:crypto";
import type { ScreenshotCommit, ScreenshotPreview, ScreenshotTarget } from "../shared/canvasScreenshot";

// One original in memory. Closing the dialog, leaving a board or losing its renderer releases it.
let target: ScreenshotTarget | null = null;
let pending: { id: string; image: Electron.NativeImage } | null = null;

export function setScreenshotTarget(next: ScreenshotTarget | null): void {
  pending = null;
  target = next;
}

export function screenshotTarget() { return target; }
export function hasPendingScreenshot() { return !!pending; }

export function discardScreenshot(id: string): void {
  if (pending?.id === id) pending = null;
}

export function previewScreenshot(owner: ScreenshotTarget, image: Electron.NativeImage): ScreenshotPreview {
  if (owner !== target || pending || image.isEmpty()) throw new Error("Screenshot no longer available");
  const { width, height } = image.getSize();
  const ratio = Math.min(1, 1600 / width, 1200 / height);
  const preview = ratio < 1 ? image.resize({ width: Math.max(1, Math.round(width * ratio)) }) : image;
  const id = randomUUID();
  const url = preview.toDataURL();
  pending = { id, image };
  return { id, token: owner.token, width, height, url };
}

export function commitScreenshot(request: ScreenshotCommit, save: (projectId: string, bytes: Buffer) => string) {
  if (!pending || !target || request?.id !== pending.id) throw new Error("Screenshot is no longer available");
  const { image } = pending;
  let result = image;
  // Only explicit null means full screen. Never substitute the full image on a crop failure.
  if (request.region !== null) {
    const { sx, sy, sw, sh } = request.region ?? {};
    const { width, height } = image.getSize();
    if (![sx, sy, sw, sh].every(Number.isSafeInteger) || sx < 0 || sy < 0 ||
        sw <= 0 || sh <= 0 || sx + sw > width || sy + sh > height) {
      throw new Error("Invalid screenshot selection");
    }
    result = image.crop({ x: sx, y: sy, width: sw, height: sh });
    const size = result.getSize();
    if (result.isEmpty() || size.width !== sw || size.height !== sh) throw new Error("Cannot crop screenshot");
  }
  const bytes = result.toPNG();
  if (!bytes.length) throw new Error("Empty screenshot");
  const url = save(target.projectId, bytes);
  if (!url) throw new Error("Could not store screenshot");
  pending = null;
  return { url };
}

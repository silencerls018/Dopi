import { uiText } from '../i18n/uiText'
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { dialog, nativeImage } from "electron";

const imageExtensions = [".webp", ".png", ".jpg", ".jpeg"];
const modelExtensions = new Set([".safetensors", ".ckpt", ".pt", ".gguf"]);

export function loraRoots(installDir: string): string[] {
  const studio = path.join(installDir, "SimpAI_Studio");
  let configured: string[] = [];
  try {
    const raw = JSON.parse(fs.readFileSync(path.resolve(studio, "../../users/config.txt"), "utf8"));
    const config = Array.isArray(raw) ? raw[0] : raw;
    configured = typeof config.path_loras === "string" ? [config.path_loras] : config.path_loras || [];
  } catch {
    /* installations without user configuration use the standard locations */
  }
  return [
    ...new Set([
      ...configured.filter((item) => typeof item === "string").map((item) => path.resolve(studio, item)),
      path.resolve(studio, "../../SimpleModels/loras"),
      path.join(studio, "models/loras"),
    ]),
  ];
}

export function findLoraFiles(roots: string[], names: string[]): Map<string, string> {
  const files = new Map<string, string>();
  const normalized = new Map(
    names
      .filter((name) => !path.isAbsolute(name) && !name.split(/[\\/]/).includes(".."))
      .map((name) => [name, name.replace(/\\/g, "/").toLowerCase()]),
  );
  const visit = (root: string, folder: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) visit(root, file);
      else if (entry.isFile() && modelExtensions.has(path.extname(entry.name).toLowerCase())) {
        const relative = path.relative(root, file).replace(/\\/g, "/").toLowerCase();
        for (const [name, key] of normalized) {
          if (!files.has(name) && (key === relative || key === entry.name.toLowerCase())) files.set(name, file);
        }
      }
    }
  };
  for (const root of roots) visit(root, root);
  return files;
}

/** Preserve the Web lookup order, then recognize downloaded same-stem .preview covers. */
export function loraPreviewPath(file: string): string | undefined {
  const stem = path.basename(file, path.extname(file));
  for (const directory of [path.dirname(file), path.dirname(path.dirname(file))]) {
    for (const ext of imageExtensions) {
      const candidate = path.join(directory, stem + ext);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  for (const directory of [path.dirname(file), path.dirname(path.dirname(file))]) {
    for (const ext of imageExtensions) {
      const candidate = path.join(directory, stem + ".preview" + ext);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

type LoraDetails = { name: string; displayName?: string; preview?: string; hasPreview: boolean; available: boolean };

export class LoraLibrary {
  constructor(
    private installDir: () => string,
    private userData: () => string,
  ) {}

  private metadataPath(name: string): string {
    const id = createHash("sha256")
      .update(`${this.installDir()}\0${name.replace(/\\/g, "/").toLowerCase()}`)
      .digest("hex");
    return path.join(this.userData(), "cthink-loras", `${id}.json`);
  }

  private metadata(name: string): { displayName?: string; preview?: string } {
    try {
      return JSON.parse(fs.readFileSync(this.metadataPath(name), "utf8"));
    } catch {
      return {};
    }
  }

  private thumbnail(file: string): string {
    if (fs.statSync(file).size > 20 * 1024 * 1024) throw new Error("封面图片请小于 20 MB");
    // Electron nativeImage cannot decode WebP on Windows; Chromium can display it directly.
    const bytes = fs.readFileSync(file);
    if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
      return `data:image/webp;base64,${bytes.toString("base64")}`;
    }
    const image = nativeImage.createFromPath(file);
    if (image.isEmpty()) throw new Error("无法读取这张图片，请选择 PNG、JPEG 或 WebP 图片");
    const size = image.getSize();
    return image.resize(size.width > size.height ? { width: 320 } : { height: 320 }).toDataURL();
  }

  details(names: string[], includePreview = true): LoraDetails[] {
    if (!Array.isArray(names) || names.length > 80 || names.some((name) => typeof name !== "string")) {
      throw new Error("一次最多读取 80 个 LoRA");
    }
    const files = findLoraFiles(loraRoots(this.installDir()), names);
    return names.map((name) => {
      const file = files.get(name);
      const stored = this.metadata(name);
      const original = file ? loraPreviewPath(file) : undefined;
      const hasPreview = Boolean(stored.preview || original);
      let preview = includePreview ? stored.preview : undefined;
      if (includePreview && !preview && file) {
        if (original) {
          try {
            preview = this.thumbnail(original);
          } catch {
            /* retain a usable card without a thumbnail */
          }
        }
      }
      return { name, displayName: stored.displayName, preview, hasPreview, available: Boolean(file) };
    });
  }

  async save(payload: {
    name: string;
    displayName?: string;
    chooseImage?: boolean;
  }): Promise<{ canceled?: boolean; item?: LoraDetails }> {
    const name = String(payload.name || "");
    const file = findLoraFiles(loraRoots(this.installDir()), [name]).get(name);
    if (!file) throw new Error("找不到这个 LoRA 文件，请刷新模型列表");
    const stored = this.metadata(name);
    if (payload.chooseImage) {
      const result = await dialog.showOpenDialog({
        title: uiText('selectALoraCoverImage'),
        defaultPath: path.dirname(file),
        properties: ["openFile"],
        filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp"] }],
      });
      if (result.canceled || !result.filePaths[0]) return { canceled: true };
      stored.preview = this.thumbnail(result.filePaths[0]);
    }
    if (typeof payload.displayName === "string") stored.displayName = payload.displayName.trim().slice(0, 160);
    const target = this.metadataPath(name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, JSON.stringify(stored), "utf8");
    return { item: this.details([name])[0] };
  }
}

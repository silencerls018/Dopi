// 「我的库」持久化 —— oxlyc 第一个用户级(跨项目)存储。
// 单文件 prompt-library-user.json 落 getSettingsRoot()(userData,非项目目录),原子写 + 惰性水合。
// 拷贝语义:送上画布是复制 prompt 进节点,这里只管「用户手写攒的提示词」这份清单的 CRUD。
import crypto from "node:crypto";
import fs from 'node:fs';
import path from "node:path";
import { writeJsonFileAtomic } from "../jsonFile";
import { getSettingsRoot, readJson } from "../runtimePaths";
import type { LibraryPrompt, PromptMediaType, PromptReferenceImage } from "./promptLibraryTypes";
import { coverFingerprint, mergeSharedPrompts, promptFingerprint, readSharedPromptBundle, referencesFingerprint, sharedPromptBundlePath } from './sharedPromptBundle';
import { installSharedMedia } from './sharedPromptMedia';

const FILE = "prompt-library-user.json"; // 落 userData(OXLYC_SETTINGS_DIR 可覆盖,隔离 eval/测试)

export type UserPromptInput = {
  cover?: { url: string; type: PromptMediaType } | null;
  title?: string;
  prompt: string;
  promptType: PromptMediaType;
  /** 可选:分类/来源标签(素材面收敛 2026-07-22:网页提取/自定义分类迁移落这)。 */
  tags?: string[];
  /** 可选:参考图(多张;封面 mediaUrl 缺省取首图)。 */
  referenceImages?: PromptReferenceImage[];
};

function sanitizeReferenceImages(raw: unknown): PromptReferenceImage[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is PromptReferenceImage => Boolean(item) && typeof item === "object" && typeof (item as PromptReferenceImage).url === "string" && (item as PromptReferenceImage).url.length > 0)
    .map((item) => ({
      url: item.url,
      ...(typeof item.title === "string" && item.title ? { title: item.title } : {}),
      ...(typeof item.sourceUrl === "string" && item.sourceUrl ? { sourceUrl: item.sourceUrl } : {}),
    }));
}

function coverMedia(cover: UserPromptInput["cover"], promptType: PromptMediaType, url: string, type: PromptMediaType) {
  if (cover === null) return { mediaUrl: "", mediaType: promptType };
  if (cover !== undefined) {
    if (!cover || typeof cover.url !== "string" || !cover.url.trim() || !["image", "video"].includes(cover.type)) throw new Error("封面素材无效");
    if (promptType === "image" && cover.type !== "image") throw new Error("图片提示词只支持图片封面");
    return { mediaUrl: cover.url, mediaType: cover.type };
  }
  if (promptType === "image" && type === "video") return { mediaUrl: "", mediaType: promptType };
  return { mediaUrl: url, mediaType: url ? type : promptType };
}

function sanitizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((tag) => String(tag).trim()).filter(Boolean).slice(0, 8);
}

let cache: LibraryPrompt[] | null = null;

function filePath(): string {
  return path.join(getSettingsRoot(), FILE);
}

/** 首次访问从盘水合;之后走内存。文件不存在/损坏 → 空清单。 */
function load(): LibraryPrompt[] {
  if (cache) return cache;
  const raw = readJson<unknown[]>(filePath(), []);
  cache = Array.isArray(raw) ? raw.filter(isUserPrompt) : [];
  return cache;
}

function isUserPrompt(raw: unknown): raw is LibraryPrompt {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as Record<string, unknown>;
  return typeof r.id === "string" && typeof r.prompt === "string" && r.origin === "user";
}

function persist(list: LibraryPrompt[]): void {
  writeJsonFileAtomic(filePath(), list);
  cache = list;
}

/** Never called by list/load: only the user's sync button imports a shipped bundle. */
export async function syncSharedPrompts(bundleFile = sharedPromptBundlePath(), promotions: ReadonlyMap<string, string> = new Map(),
  onMediaProgress?: (completed: number, total: number) => void) {
  const bundle = readSharedPromptBundle(bundleFile);
  const original = fs.existsSync(filePath()) ? fs.readFileSync(filePath(), 'utf8') : null;
  const unchanged = () => original === (fs.existsSync(filePath()) ? fs.readFileSync(filePath(), 'utf8') : null);
  let local: LibraryPrompt[] = [];
  if (original !== null) {
    const raw: unknown = JSON.parse(original);
    if (!Array.isArray(raw) || !raw.every(isUserPrompt)) throw new Error('本地提示词库格式异常，未同步或覆盖。');
    local = raw;
  }
  const prepared = local.map(item => {
    const sharedId = promotions.get(item.id);
    if (!sharedId) return item;
    return { ...item, source: '共享提示词', sourceId: 'shared-prompts',
      sharedPrompt: { id: sharedId, fingerprint: promptFingerprint(item),
        coverFingerprint: coverFingerprint(item), referencesFingerprint: referencesFingerprint(item) } };
  });
  const merged = mergeSharedPrompts(prepared, bundle);
  if (promotions.size) merged.changed = true;
  const requiredUrls = new Set(merged.prompts.flatMap(item => [item.mediaUrl, ...(item.referenceImages ?? []).map(ref => ref.url)]));
  const media = await installSharedMedia(bundle, bundleFile, requiredUrls, onMediaProgress);
  try {
    // Media preparation yields to CRUD IPC. Check again, then commit without
    // awaiting so a user's in-flight edits can never be overwritten.
    if (!unchanged()) throw new Error('同步期间本地提示词发生变化，请重新同步；已保留你的修改。');
    if (merged.changed) {
      if (fs.existsSync(filePath())) {
        const backup = path.join(getSettingsRoot(), 'prompt-library-backups');
        fs.mkdirSync(backup, { recursive: true });
        fs.copyFileSync(filePath(), path.join(backup, `${Date.now()}-${crypto.randomUUID()}.json`));
      }
      persist(merged.prompts);
    } else cache = local;
    return { prompts: listUserPrompts(), ...merged.counts };
  } catch (error) {
    // A concurrent edit may now reference newly copied content-addressed media.
    if (unchanged()) await media.rollback();
    throw error;
  }
}

function makePromptType(value: unknown): PromptMediaType {
  return value === "video" ? "video" : "image";
}

export function listUserPrompts(): LibraryPrompt[] {
  // 最近更新在前(新建/编辑即冒泡到顶,贴「我刚存的」直觉)。
  return [...load()].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
}

export function addUserPrompt(input: UserPromptInput): LibraryPrompt {
  const prompt = String(input.prompt ?? "").trim();
  if (!prompt) throw new Error("提示词不能为空");
  const now = new Date().toISOString();
  const promptType = makePromptType(input.promptType);
  const referenceImages = sanitizeReferenceImages(input.referenceImages);
  const tags = sanitizeTags(input.tags);
  const item: LibraryPrompt = {
    id: `user-${crypto.randomUUID()}`,
    title: String(input.title ?? "").trim() || "未命名提示词",
    prompt,
    // 封面缺省取首张参考图(网页提取卡带截图/原图,进库即有封面)。
    ...coverMedia(input.cover, promptType, referenceImages[0]?.url ?? "", referenceImages.length ? "image" : promptType),
    promptType,
    origin: "user",
    source: "我的",
    sourceId: "user",
    sourceUrl: "",
    updatedAt: now,
    ...(tags.length ? { tags } : {}),
    ...(referenceImages.length ? { referenceImages } : {}),
  };
  persist([item, ...load()]);
  return item;
}

export function updateUserPrompt(id: string, patch: Partial<UserPromptInput>): LibraryPrompt[] {
  const next = load().map((item) => {
    if (item.id !== id) return item;
    const prompt = patch.prompt !== undefined ? String(patch.prompt).trim() || item.prompt : item.prompt;
    const promptType = patch.promptType !== undefined ? makePromptType(patch.promptType) : item.promptType;
    const title = patch.title !== undefined ? String(patch.title).trim() || "未命名提示词" : item.title;
    const referenceImages = patch.referenceImages !== undefined ? sanitizeReferenceImages(patch.referenceImages) : item.referenceImages;
    return {
      ...item,
      title,
      prompt,
      promptType,
      ...coverMedia(patch.cover, promptType,
        patch.referenceImages !== undefined ? referenceImages?.[0]?.url ?? "" : item.mediaUrl,
        patch.referenceImages !== undefined ? (referenceImages?.length ? "image" : promptType) : item.mediaType),
      ...(referenceImages?.length ? { referenceImages } : { referenceImages: undefined }),
      updatedAt: new Date().toISOString(),
      ...(item.sharedPrompt && item.sourceId === 'shared-prompts' ? {
        sharedPrompt: { ...item.sharedPrompt,
          ...(patch.cover !== undefined || patch.referenceImages !== undefined || (patch.promptType !== undefined && promptType !== item.promptType) ? { localCoverEdited: true } : {}),
          ...(patch.referenceImages !== undefined ? { localReferencesEdited: true } : {}),
        },
      } : {}),
    };
  });
  persist(next);
  return listUserPrompts();
}

export function deleteUserPrompt(id: string): LibraryPrompt[] {
  persist(load().filter((item) => item.id !== id));
  return listUserPrompts();
}

/** 测试用:清内存缓存,下次从盘重读。 */
export function resetUserPromptCache(): void {
  cache = null;
}

import { availableMediaPath, createMediaKey, indexMedia, linkOrCopyMedia, mediaFolder, mediaRelativePath, resolveMediaPath, hasMediaPointer, usesMediaLayout } from './managedMedia';
import { writeJsonFileAtomic } from '../jsonFile';
import { absolutePathFromLocalAssetUrlAnyProject } from './localAssetFile';
import crypto from "node:crypto";
import { scanAssetFiles } from './asyncAssetScan';
import { projectAssetListingCache } from './projectAssetListingCache';
import { listUserPrompts } from '../promptLibrary/userPromptStore';
import { legacyPromptCoverUrls } from '../promptLibrary/legacyPromptCovers';
import fs from "node:fs";
import path from "node:path";
import { hardenedFetch, type HardenedFetchResult } from "../hardenedFetch";
import { downloadLibtvResultViaCli, isLibtvResultUrl } from "../catalog/libtvDownloadFallback";
import { sniffMediaContentType } from "./sniffMediaContentType";
import { fitSixhomeShot4kImage } from './sixhomeShot4kImage';
import { isJsonRecord, nowIso, type JsonRecord } from "../jsonUtils";
import { projectDirById, readProject, sanitizeName } from "../projects/repository";
import { activeSceneFolderName, ensureSceneFolder, normalizeSceneFolderName } from "../workspace/sceneFolder";
import { workspaceProjectFile } from "../workspace/workspacePaths";
import { fileStamp } from "../workspace/fileStamp";
import { ensureDir } from "../runtimePaths";
import { broadcastAssetsUpdated } from "./assetEvents";
import { collectFilesRecursively, parseDataUrl } from "./assetBytes";
import {
  assetBucketFromMeta,
  assetKindFromContentType,
  contentTypeFromPath,
  extensionFromMime,
  extensionFromUrl,
  generatedAssetFolder,
  localAssetUrl,
  sanitizeAssetMetaForKind,
  stableAssetId,
} from "./assetPaths";

export type LocalAssetRecord = {
  id: string;
  name: string;
  userId: "local";
  projectId: string;
  createdAt: string;
  updatedAt: string;
  data: {
    url: string;
    relativePath: string;
    absolutePath: string;
    contentType: string;
    size: number;
    kind: string;
  } & JsonRecord;
};

function readAssetSidecarMeta(absolutePath: string): JsonRecord {
  try {
    const parsed = JSON.parse(fs.readFileSync(`${absolutePath}.meta`, "utf8"));
    return isJsonRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeAssetSidecarMeta(absolutePath: string, meta: JsonRecord): void {
  const sidecar: JsonRecord = {};
  for (const [key, value] of Object.entries(meta)) {
    if (value !== undefined) sidecar[key] = value;
  }
  if (Object.keys(sidecar).length === 0) return;
  try {
    fs.writeFileSync(`${absolutePath}.meta`, JSON.stringify(sidecar));
  } catch {
    /* non-fatal */
  }
}

function uniqueAssetPath(
  projectId: string,
  fileName: string,
  contentType: string,
  bucket: "generated" | "imported" = "generated",
  sceneName = "",
): { absolutePath: string; relativePath: string; mediaKey?: string } {
  const projectDir = projectDirById(projectId);
  if (!projectDir) throw new Error("Project not found");
  const today = new Date().toISOString().slice(0, 10);
  const effectiveSceneName = sceneName || activeSceneFolderName(projectId);
  if (usesMediaLayout(projectDir)) {
    const parsed = path.parse(sanitizeName(fileName, 'asset'));
    const ext = parsed.ext || '.' + extensionFromMime(contentType, 'bin');
    const folder = mediaFolder(bucket === 'generated', effectiveSceneName ? normalizeSceneFolderName(effectiveSceneName) : '', contentType);
    const absolutePath = availableMediaPath(projectDir, folder, parsed.name, ext);
    return { absolutePath, relativePath: mediaRelativePath(projectDir, absolutePath), mediaKey: createMediaKey(absolutePath) };
  }
  const normalizedSceneName = effectiveSceneName ? normalizeSceneFolderName(effectiveSceneName) : "";
  const assetDir = bucket === "generated" && normalizedSceneName
    ? path.join(ensureSceneFolder(projectId, normalizedSceneName).absolutePath, generatedAssetFolder(contentType))
    : bucket === "generated"
    ? path.join(projectDir, "assets", bucket, generatedAssetFolder(contentType), today)
    : path.join(projectDir, "assets", bucket, today);
  ensureDir(assetDir);
  const parsed = path.parse(sanitizeName(fileName, "asset.bin"));
  const base = parsed.name || "asset";
  // Long provider filenames can lose their suffix in sanitizeName. Keep the
  // known media type instead of turning a valid PNG/MP4 into an opaque .bin.
  const ext = parsed.ext || `.${extensionFromMime(contentType)}`;
  let absolutePath = path.join(assetDir, `${base}${ext}`);
  for (let index = 2; fs.existsSync(absolutePath) || hasMediaPointer(projectDir, mediaRelativePath(projectDir, absolutePath)); index += 1) {
    absolutePath = path.join(assetDir, `${base}-${index}${ext}`);
  }
  return {
    absolutePath,
    relativePath: path.relative(projectDir, absolutePath).replace(/\\/g, "/"),
  };
}

function storeMedia(projectId: string, fileName: string, contentType: string, rawMeta: JsonRecord,
  write: (destination: string) => void) {
  const meta = sanitizeAssetMetaForKind(rawMeta);
  const { absolutePath, relativePath, mediaKey } = uniqueAssetPath(projectId, fileName, contentType, assetBucketFromMeta(meta), String(meta.sceneName || ""));
  write(absolutePath);
  try {
    if (mediaKey) {
      writeJsonFileAtomic(absolutePath + '.meta', { ...meta, mediaKey });
      indexMedia(projectDirById(projectId)!, mediaKey, absolutePath);
    } else writeAssetSidecarMeta(absolutePath, meta);
  } catch (error) {
    fs.rmSync(absolutePath + '.meta', { force: true });
    fs.rmSync(absolutePath, { force: true });
    throw error;
  }
  const key = mediaKey || relativePath;
  const time = nowIso();
  broadcastAssetsUpdated(projectId);
  return {
    id: mediaKey ? stableAssetId(projectId, key) : `asset-${crypto.randomUUID()}`,
    name: mediaKey ? path.basename(absolutePath) : sanitizeName(fileName, "asset"),
    userId: "local", projectId, createdAt: time, updatedAt: time,
    data: { ...meta, url: localAssetUrl(projectId, key), relativePath, absolutePath, contentType,
      size: fs.statSync(absolutePath).size },
  };
}

export function writeAsset(projectId: string, bytes: Buffer, fileName: string, contentType: string, meta: JsonRecord): unknown {
  return storeMedia(projectId, fileName, contentType, meta, dest => fs.writeFileSync(dest, bytes, { flag: 'wx' }));
}

export function moveAssetFile(projectId: string, sourcePath: string, fileName: string, contentType: string, meta: JsonRecord): unknown {
  const saved = storeMedia(projectId, fileName, contentType, meta, dest => linkOrCopyMedia(sourcePath, dest));
  fs.unlinkSync(sourcePath);
  return saved;
}

type RemoteAssetImportOptions = {
  /** 仅供 main 进程内部已配置的本地生成服务使用；renderer IPC 无法注入第二参数。 */
  trustedPrivateOrigin?: string;
  shotBlocking4kDelivery?: boolean;
};

// 同一远端成品可能同时被「生成出口、本体检、启动补救」命中。共享在途下载，避免对 CDN 并发连击。
const remoteAssetDownloads = new Map<string, Promise<HardenedFetchResult>>();

function downloadRemoteAssetOnce(url: string, options: Parameters<typeof hardenedFetch>[1]): Promise<HardenedFetchResult> {
  const key = url.trim();
  const existing = remoteAssetDownloads.get(key);
  if (existing) return existing;
  const pending = hardenedFetch(url, options).finally(() => {
    if (remoteAssetDownloads.get(key) === pending) remoteAssetDownloads.delete(key);
  });
  remoteAssetDownloads.set(key, pending);
  return pending;
}

/** Use the submitted node title for canvas outputs while preserving their actual media extension. */
export function generatedAssetFileName(title: string, extension: string): string {
  const safe = sanitizeName(title, "asset").slice(0, 90);
  return safe.toLowerCase().endsWith(`.${extension.toLowerCase()}`) ? safe : `${safe}.${extension}`;
}

export async function importRemoteAsset(payload: unknown, options: RemoteAssetImportOptions = {}): Promise<unknown> {
  const raw = payload as JsonRecord;
  const projectId = String(raw.projectId || "").trim();
  const url = String(raw.url || "").trim();
  if (!projectId) throw new Error("projectId is required");
  if (!url) throw new Error("url is required");
  const nodeTitle = typeof raw.nodeTitle === "string" ? sanitizeName(raw.nodeTitle.trim(), "").slice(0, 90) : "";
  const preferredFileName = typeof raw.preferredFileName === "string" ? raw.preferredFileName.trim() : "";
  if (url.startsWith("oxlyc-local://")) {
    const root = projectDirById(projectId);
    if (raw.copyToProject === true && root && usesMediaLayout(root)) {
      const source = absolutePathFromLocalAssetUrlAnyProject(url);
      if (!source) throw new Error('素材文件不存在');
      const mime = contentTypeFromPath(source);
      if (!/^(image|video|audio)\//.test(mime) && mime !== 'text/markdown') throw new Error('不支持的媒体格式');
      const own = path.relative(root, source);
      const key = readAssetSidecarMeta(source).mediaKey;
      if (!own.startsWith('..') && !path.isAbsolute(own) && typeof key === 'string' && resolveMediaPath(root, key) === source) {
        return localAssetRecordFromAbsolutePath(projectId, source);
      }
      return storeMedia(projectId, path.basename(source), mime, { kind: 'upload' },
        dest => fs.copyFileSync(source, dest, fs.constants.COPYFILE_EXCL));
    }
    return {
      id: `asset-${crypto.randomUUID()}`,
      name: String(raw.fileName || "local asset"),
      userId: "local",
      projectId,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      data: { url, kind: raw.kind || "local" },
    };
  }
  if (url.startsWith("data:")) {
    const parsed = parseDataUrl(url);
    const fit = options.shotBlocking4kDelivery ? await fitSixhomeShot4kImage(parsed.bytes) : undefined;
    const type = fit?.contentType ?? parsed.contentType;
    const ext = extensionFromMime(type, "bin");
    const name = preferredFileName || (nodeTitle ? generatedAssetFileName(nodeTitle, ext) : String(raw.fileName || `asset-${Date.now()}.${ext}`));
    return writeAsset(
      projectId,
      fit?.bytes ?? parsed.bytes,
      fit ? path.parse(name).name + '.' + ext : name,
      type,
      { kind: raw.kind || "generated", originalUrl: null, ownerNodeId: raw.ownerNodeId || null, nodeTitle, sceneName: raw.sceneName || null,
        ...(fit && {shotBlocking4kDelivery:true, width:fit.width, height:fit.height}) },
    );
  }
  if (!/^https?:\/\//i.test(url)) throw new Error("Only http(s), data, and oxlyc-local assets are supported");
  // 同一个生成结果可能被主进程出口、renderer 兜底和用户重试同时命中。
  // 已经落过盘就复用原件；否则每个调用者都会在共享下载结束后各写一份 `-2/-3`。
  const destination = nodeTitle ? { sceneName: String(raw.sceneName || ""), nodeId: String(raw.ownerNodeId || ""), nodeTitle } : undefined;
  const fittedDelivery = options.shotBlocking4kDelivery === true;
  const existingBeforeDownload = findProjectAssetPathByOriginalUrl(projectId, url, destination, fittedDelivery);
  if (existingBeforeDownload) return localAssetRecordFromAbsolutePath(projectId, existingBeforeDownload);
  const maxBytes = 200 * 1024 * 1024;
  let fetched: HardenedFetchResult;
  try {
    fetched = await downloadRemoteAssetOnce(url, {
      timeoutMs: 60_000,
      maxBytes,
      ...(options.trustedPrivateOrigin ? { allowedPrivateOrigins: [options.trustedPrivateOrigin] } : {}),
    });
  } catch (directError) {
    if (!isLibtvResultUrl(url)) throw directError;
    try {
      const bytes = await downloadLibtvResultViaCli(url, maxBytes);
      fetched = { bytes, contentType: "application/octet-stream", status: 200, finalUrl: url, truncated: false };
    } catch (cliError) {
      throw new AggregateError([directError, cliError], "LibTV 成品直连与官方节点下载均失败", { cause: cliError });
    }
  }
  const bytes = fetched.bytes;
  const reportedContentType = fetched.contentType.split(";")[0]?.trim().toLowerCase() || "";
  const reportedIsAllowed = /^(?:image|video|audio|model)\//.test(reportedContentType)
    || reportedContentType === "application/octet-stream"
    || reportedContentType === "application/gltf+json"
    || reportedContentType === "application/gltf-buffer";
  // 部分生成商 CDN（实测 LibTV）返回真实 PNG 字节，却错误声明 text/plain。
  // 仅当文件魔数能识别为图片/视频时纠正；HTML/JSON/任意文本仍拒绝，不能靠扩展名蒙混过关。
  // application/octet-stream 只表示服务端没告诉我们类型，不能把它当成真实文件类型；
  // CLI 兜底正是这个类型。必须读魔数，否则 PNG/MP4 会被错误放进 `files`。
  const sniffedContentType = !reportedIsAllowed || reportedContentType === "application/octet-stream"
    ? sniffMediaContentType(bytes)
    : null;
  if (!reportedIsAllowed && !sniffedContentType) {
    throw new Error(
      `Unsupported content type: ${reportedContentType || "<empty>"} (expected media bytes or application/octet-stream)`,
    );
  }
  const fit = fittedDelivery ? await fitSixhomeShot4kImage(bytes) : undefined;
  const contentType = fit?.contentType || sniffedContentType || reportedContentType || "application/octet-stream";
  const ext = extensionFromMime(contentType, extensionFromUrl(url));
  const fileName = preferredFileName || (nodeTitle
    ? generatedAssetFileName(nodeTitle, ext)
    : String(raw.fileName || path.basename(new URL(url).pathname) || `asset-${Date.now()}.${ext}`));
  // 两个并发调用可以共用同一次下载；第一个写盘后，第二个在这里复查并复用，避免重复文件。
  const existingAfterDownload = findProjectAssetPathByOriginalUrl(projectId, url, destination, fittedDelivery);
  if (existingAfterDownload) return localAssetRecordFromAbsolutePath(projectId, existingAfterDownload);
  const finalName = fit ? path.parse(fileName).name + '.' + ext : fileName.includes(".") ? fileName : `${fileName}.${ext}`;
  return writeAsset(projectId, fit?.bytes ?? bytes, finalName, contentType, {
    kind: raw.kind || "generated",
    ...(fit && {shotBlocking4kDelivery:true, width:fit.width, height:fit.height}),
    originalUrl: url,
    ownerNodeId: raw.ownerNodeId || null,
    ...(nodeTitle ? { nodeTitle } : {}),
    sceneName: raw.sceneName || null,
  });
}

function sceneFolders(payload: unknown): string[] {
  const canvases = (payload as { generationCanvases?: Array<{ name?: unknown }> } | undefined)?.generationCanvases
  return Array.isArray(canvases) ? canvases.map(canvas => normalizeSceneFolderName(canvas.name)) : []
}

// Remember only the active manifest's folder names. Always discover files and
// scene markers afresh, even if a user copied them in without opening DOPI.
let recentScenes: { projectId: string; projectDir: string; stamp: string; names: string[] } | undefined
function assetListingScope(projectId: string, projectDir: string) {
  const coverPrefix = localAssetUrl(projectId, 'assets/imported/')
  const covers = listUserPrompts().filter(prompt => prompt.mediaUrl?.startsWith(coverPrefix) &&
    !prompt.referenceImages?.some(image => image.url === prompt.mediaUrl))
  const stamp = fileStamp(workspaceProjectFile(projectDir))
  if (!covers.length && stamp && recentScenes?.stamp === stamp &&
      recentScenes.projectId === projectId && recentScenes.projectDir === projectDir) {
    return { roots: projectAssetRoots(projectDir, recentScenes.names), hiddenPromptCovers: new Set<string>() }
  }
  const project = readProject(projectId)
  const names = sceneFolders(project?.payload)
  if (stamp && project) recentScenes = { projectId, projectDir, stamp, names }
  return { roots: projectAssetRoots(projectDir, names), hiddenPromptCovers: legacyPromptCoverUrls(covers, project?.payload) }
}

function projectAssetRoots(projectDir: string, names: readonly string[]): string[] {
  const roots = ['assets', '素材', '成果'].map(folder => path.join(projectDir, folder)).filter(dir => fs.existsSync(dir) && !fs.lstatSync(dir).isSymbolicLink())
  for (const name of names) {
    const sceneDir = path.join(projectDir, name)
    if (fs.existsSync(sceneDir)) roots.push(sceneDir)
  }
  try {
    for (const entry of fs.readdirSync(projectDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const sceneDir = path.join(projectDir, entry.name)
      if (fs.existsSync(path.join(sceneDir, '.oxlyc-scene.json'))) roots.push(sceneDir)
    }
  } catch {
    // 项目目录在扫描期间不可用时，让上层按空列表降级。
  }
  return [...new Set(roots)]
}

/**
 * 按生成商原链反查已经落到项目里的素材。
 * 用于胶片条/抽帧：时间轴的旧 clip 可能还保存远程 providerUrl，但本地原件其实已在。
 */
export function findProjectAssetPathByOriginalUrl(projectId: string, originalUrl: string, destination?: { sceneName: string; nodeId: string; nodeTitle: string }, fittedDelivery?: boolean): string | null {
  const wanted = originalUrl.trim();
  const projectDir = projectDirById(projectId);
  if (!wanted || !projectDir) return null;
  for (const root of projectAssetRoots(projectDir, sceneFolders(readProject(projectId)?.payload))) {
    for (const absolutePath of collectFilesRecursively(root)) {
      if (absolutePath.endsWith(".meta") || path.basename(absolutePath) === ".oxlyc-scene.json") continue;
      const meta = readAssetSidecarMeta(absolutePath);
      if (meta.originalUrl !== wanted) continue;
      if (fittedDelivery !== undefined && (meta.shotBlocking4kDelivery === true) !== fittedDelivery) continue;
      if (destination && (meta.ownerNodeId !== destination.nodeId || meta.nodeTitle !== destination.nodeTitle || String(meta.sceneName || "") !== destination.sceneName)) continue;
      try {
        if (fs.statSync(absolutePath).isFile()) return absolutePath;
      } catch {
        // 扫描期间文件被移动时继续找下一份。
      }
    }
  }
  return null;
}

function localAssetRecordFromAbsolutePath(projectId: string, absolutePath: string): LocalAssetRecord {
  const projectDir = projectDirById(projectId);
  if (!projectDir) throw new Error("Project not found");
  const stat = fs.statSync(absolutePath);
  const relativePath = path.relative(projectDir, absolutePath).replace(/\\/g, "/");
  const contentType = contentTypeFromPath(absolutePath);
  const meta = readAssetSidecarMeta(absolutePath);
  const timestamp = new Date(stat.mtimeMs).toISOString();
  return {
    id: stableAssetId(projectId, String(meta.mediaKey || relativePath)),
    name: path.basename(absolutePath),
    userId: "local",
    projectId,
    createdAt: timestamp,
    updatedAt: timestamp,
    data: {
      ...meta,
      url: localAssetUrl(projectId, String(meta.mediaKey || relativePath)),
      relativePath,
      absolutePath,
      contentType,
      size: stat.size,
      kind: typeof meta.kind === "string" && meta.kind.trim() ? meta.kind : assetKindFromContentType(contentType),
    },
  };
}

export async function listProjectAssetsAsync(payload: unknown): Promise<{ items: LocalAssetRecord[]; cursor: string | null }> {
  const raw = payload as JsonRecord | undefined;
  const projectId = String(raw?.projectId || '').trim();
  if (!projectId) throw new Error('projectId is required');
  const projectDir = projectDirById(projectId);
  if (!projectDir) return { items: [], cursor: null };
  const requestedLimit = typeof raw?.limit === 'number' && Number.isFinite(raw.limit) ? Math.floor(raw.limit) : 200;
  const limit = Math.max(1, Math.min(500, requestedLimit));
  const offset = Math.max(0, Number.parseInt(String(raw?.cursor || '0'), 10) || 0);
  const kindFilter = typeof raw?.kind === 'string' ? raw.kind.trim() : '';
  const records = await projectAssetListingCache.read(projectId, projectDir, offset > 0, async () => {
    const { roots, hiddenPromptCovers } = assetListingScope(projectId, projectDir);
    const records: LocalAssetRecord[] = [];
    for await (const { absolutePath, stat, meta: sidecarMeta } of scanAssetFiles(roots)) {
      const relativePath = path.relative(projectDir, absolutePath).replace(/\\/g, '/');
      if (hiddenPromptCovers.has(localAssetUrl(projectId, relativePath))) continue;
      const contentType = contentTypeFromPath(absolutePath);
      const mediaKind = assetKindFromContentType(contentType);
      const sidecarKind = typeof sidecarMeta.kind === 'string' ? sidecarMeta.kind.trim() : '';
      const kind = sidecarKind || mediaKind;
      records.push({
        id: stableAssetId(projectId, String(sidecarMeta.mediaKey || relativePath)), name: path.basename(absolutePath), userId: 'local', projectId,
        createdAt: new Date(stat.birthtimeMs || stat.mtimeMs).toISOString(), updatedAt: new Date(stat.mtimeMs).toISOString(),
        data: {
          ...sidecarMeta, url: localAssetUrl(projectId, String(sidecarMeta.mediaKey || relativePath)), relativePath, absolutePath,
          contentType, size: stat.size, kind,
          mediaType: typeof sidecarMeta.mediaType === 'string' && sidecarMeta.mediaType
            ? sidecarMeta.mediaType : ['image', 'video', 'audio'].includes(mediaKind) ? mediaKind : undefined,
        },
      });
    }
    records.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    return records;
  });
  const filtered = kindFilter ? records.filter((record) => record.data.kind === kindFilter) : records;
  const items = filtered.slice(offset, offset + limit);
  return { items, cursor: offset + items.length < filtered.length ? String(offset + items.length) : null };
}

// Keep the synchronous API for existing non-interactive seed callers. UI IPC
// must use listProjectAssetsAsync; an async IPC wrapper around this is not enough.
export function listProjectAssets(payload: unknown): { items: LocalAssetRecord[]; cursor: string | null } {
  const raw = payload as JsonRecord | undefined;
  const projectId = String(raw?.projectId || "").trim();
  if (!projectId) throw new Error("projectId is required");
  const projectDir = projectDirById(projectId);
  if (!projectDir) return { items: [], cursor: null };
  const requestedLimit = typeof raw?.limit === "number" && Number.isFinite(raw.limit) ? Math.floor(raw.limit) : 200;
  const limit = Math.max(1, Math.min(500, requestedLimit));
  const offset = Math.max(0, Number.parseInt(String(raw?.cursor || "0"), 10) || 0);
  const kindFilter = typeof raw?.kind === "string" && raw.kind.trim() ? raw.kind.trim() : "";
  const { roots, hiddenPromptCovers } = assetListingScope(projectId, projectDir);
  const records = roots.flatMap((root) => collectFilesRecursively(root))
    .flatMap((absolutePath): LocalAssetRecord[] => {
      try {
        if (absolutePath.endsWith(".meta") || path.basename(absolutePath) === '.oxlyc-scene.json') return [];
        const stat = fs.statSync(absolutePath);
        const relativePath = path.relative(projectDir, absolutePath).replace(/\\/g, "/");
        if (hiddenPromptCovers.has(localAssetUrl(projectId, relativePath))) return [];
        const contentType = contentTypeFromPath(absolutePath);
        const sidecarMeta = readAssetSidecarMeta(absolutePath);
        const mediaKind = assetKindFromContentType(contentType);
        const sidecarKind =
          typeof sidecarMeta.kind === "string" && sidecarMeta.kind.trim() ? sidecarMeta.kind.trim() : "";
        const kind = sidecarKind || mediaKind;
        if (kindFilter && kind !== kindFilter) return [];
        const createdAt = new Date(stat.birthtimeMs || stat.mtimeMs).toISOString();
        const updatedAt = new Date(stat.mtimeMs).toISOString();
        return [
          {
            id: stableAssetId(projectId, String(sidecarMeta.mediaKey || relativePath)),
            name: path.basename(absolutePath),
            userId: "local",
            projectId,
            createdAt,
            updatedAt,
            data: {
              ...sidecarMeta,
              url: localAssetUrl(projectId, String(sidecarMeta.mediaKey || relativePath)),
              relativePath,
              absolutePath,
              contentType,
              size: stat.size,
              kind,
              mediaType:
                typeof sidecarMeta.mediaType === "string" && sidecarMeta.mediaType
                  ? sidecarMeta.mediaType
                  : mediaKind === "image" || mediaKind === "video" || mediaKind === "audio"
                    ? mediaKind
                    : undefined,
            },
          },
        ];
      } catch {
        return [];
      }
    })
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const items = records.slice(offset, offset + limit);
  const nextOffset = offset + items.length;
  return {
    items,
    cursor: nextOffset < records.length ? String(nextOffset) : null,
  };
}

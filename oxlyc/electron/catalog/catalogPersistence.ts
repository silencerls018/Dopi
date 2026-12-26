import fs from 'node:fs';
import path from "node:path";
import { writeJsonFileAtomic } from "../jsonFile";
import { CATALOG_FILE, getSettingsRoot, readJson } from "../runtimePaths";
import { type ApiKeyRecord, cacheApiKeyRecords } from "./secrets";
import { CURRENT_CATALOG_VERSION, type CatalogState } from "./types";
import { normalizeLegacyMappings } from "./catalogNormalization";
import { migrateRelayImageEditProtocols } from "./relayImageEditMigration";
import { migrateRelayVideoImageToVideo } from "./relayVideoI2vMigration";
import { migrateRelayImageEditCapability, migrateRelayParamMaps } from "./relayLegacyMigrations";
import { migrateDocumentedAdapters, migrateDocumentedParameterControls } from './documentedAdapterMigration';

export function catalogPath(): string {
  return path.join(getSettingsRoot(), CATALOG_FILE);
}

export function defaultCatalog(): CatalogState {
  // v0.8: empty catalog. Fresh users add their own models via the Wizard.
  // No more phantom seed entries (chatfire/sora/gpt-4o-mini) that have no keys.
  return {
    version: CURRENT_CATALOG_VERSION,
    vendors: [],
    models: [],
    mappings: [],
    apiKeysByVendor: {},
  };
}

/**
 * 只读保护（P1·修高版本静默降级根因）：写盘前先看磁盘当前文件的版本——若它高于本应用
 * 理解的 CURRENT_CATALOG_VERSION，则**拒绝写回**（抛错），绝不把更新版应用写入的新字段
 * 以当前形状压扁丢弃。保护设在唯一写盘 choke point，覆盖所有 upsert/delete/import，而非
 * 逐函数堵症状。读路径不调它 → 高版本文件仍可读、可用。
 */
function onDiskCatalogVersion(): number | null {
  const parsed = readJson<CatalogState | null>(catalogPath(), null);
  const v = parsed?.version;
  return typeof v === "number" ? v : null;
}

const catalogListeners = new Set<() => void>();
export function onCatalogCommitted(listener: () => void) {
  catalogListeners.add(listener);
  return () => catalogListeners.delete(listener);
}

export function writeCatalog(state: CatalogState): CatalogState {
  const diskVersion = onDiskCatalogVersion();
  if (diskVersion != null && diskVersion > CURRENT_CATALOG_VERSION) {
    throw new Error(
      `[catalog] refusing to write: on-disk version ${diskVersion} > app version ${CURRENT_CATALOG_VERSION} (read-only to avoid silent downgrade). Update the app to edit this catalog.`,
    );
  }
  const vendors = state.vendors.map(({ elevenCli: _projection, ...vendor }) => vendor);
  writeJsonFileAtomic(catalogPath(), { ...state, vendors });
  // Notify after the keyring cache is ready, including bulk enable/disable and
  // imports which do not go through the individual settings IPC callbacks.
  void cacheApiKeyRecords("catalog", Object.values(state.apiKeysByVendor || {})).then(() => {
    for (const listener of catalogListeners) listener();
  });
  return state;
}

/** Persist each completed migration. Newer catalogs stay readable but cannot be overwritten. */
export function migrateCatalogForward(state: CatalogState): CatalogState {
  let s = state;

  if (!s.version || (s.version as number) < 1) {
    // Garbled state — fall back to defaults rather than risk corruption.
    return defaultCatalog();
  }

  if (s.version === 1) {
    // v1 → v2: tag remaining plaintext records for a later keyring upgrade.
    const apiKeysByVendor: Record<string, ApiKeyRecord> = {};
    for (const [k, rec] of Object.entries(s.apiKeysByVendor || {})) {
      apiKeysByVendor[k] = { ...rec, enc: rec.enc || "plain" };
    }
    s = { ...s, version: 2, apiKeysByVendor };
    writeCatalog(s);
  }

  if (s.version === 2) {
    // v2 → v3: collapse legacy {requestMapping,responseMapping} into flat
    // {create,query}. Handles three legacy shapes — bare op, v2 envelope, and
    // split create/query rows — and dedupes by (vendorKey, taskKind).
    s = { ...s, version: 3, mappings: normalizeLegacyMappings(s.mappings) };
    writeCatalog(s);
  }

  if (s.version === 3) {
    // v3 → v4: 给用户自建中转的旧图像/视频 op 补 paramMap（铁律翻译层），修「档案中性化后比例/清晰度
    // 发不出去」。只碰非内置 vendor 的 OpenAI 兼容 relay op（见 migrateRelayParamMaps）。
    const { mappings } = migrateRelayParamMaps(s.mappings);
    s = { ...s, version: 4, mappings };
    writeCatalog(s);
  }

  if (s.version === 4) {
    // v4 → v5: 存量中转 image 条目补图生图能力（image_edit mapping + supportsReferenceImages +
    // 老标准参数升级）。此前这些字段只在新接入写，老条目要「删了重加」——迁移根治（见
    // migrateRelayImageEditCapability 注释 + docs/plan/2026-07-06-i2i-reference-reliability.md）。
    const migrated = migrateRelayImageEditCapability(s);
    s = { ...migrated.state, version: 5 };
    writeCatalog(s);
  }

  if (s.version === 5) {
    // v5 → v6：同一中转的不同图片模型按真实 image_edit 协议精确分流；存量 Grok 自动修复，无需删后重加。
    const migrated = migrateRelayImageEditProtocols(s);
    s = { ...migrated.state, version: 6 };
    writeCatalog(s);
  }

  if (s.version === 6) {
    // v6 → v7：**重跑**协议分流。v6 迁移跑在「gpt-image/dall-e-2 还没接 OpenAI multipart edits」之前，
    // 故存量 gpt-image-2 等被留在 chat/completions（图生图在只认 /v1/images/edits 的中转站接不上）。
    // migrateRelayImageEditProtocols 幂等，重跑即按新智能默认把 gpt-image/dall-e-2 升到 multipart。
    // 无版本 bump 就不会重跑（v6 已是终版）——所以必须 bump 到 v7 强制存量用户也升级。
    const migrated = migrateRelayImageEditProtocols(s);
    s = { ...migrated.state, version: 7 };
    writeCatalog(s);
  }

  if (s.version === 7) {
    // v7 → v8：存量中转 video 条目补「图生视频」通道（image_to_video mapping）。接入路径此前只建
    // text_to_video，视频节点一连参考图就报「没有配置图生视频通道 · 请删除后重新接入」——而重接
    // 也不会建（根因在接入路径，已同 commit 修）。迁移让存量直接可用，不必删了重加。
    const migrated = migrateRelayVideoImageToVideo(s);
    s = { ...migrated.state, version: 8 };
    writeCatalog(s);
  }

  if (s.version === 8) {
    try { fs.copyFileSync(catalogPath(), catalogPath() + '.pre-v9.backup', fs.constants.COPYFILE_EXCL); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    s = { ...migrateDocumentedAdapters(s), version: 9 };
    writeCatalog(s);
  }

  if (s.version === 9) {
    try { fs.copyFileSync(catalogPath(), catalogPath() + '.pre-v10.backup', fs.constants.COPYFILE_EXCL); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    s = { ...migrateDocumentedParameterControls(s), version: 10 };
    writeCatalog(s);
  }

  if ((s.version as number) > CURRENT_CATALOG_VERSION) {
    // Newer file than this app understands — return it untouched so it stays
    // readable, and let `writeCatalog` REFUSE any write back (read-only guard).
    // This actually enforces "don't downgrade" instead of only warning about it.
    console.warn(`[catalog] file version ${s.version} > app version ${CURRENT_CATALOG_VERSION}; read-only (writes refused)`);
    return s;
  }

  return s;
}

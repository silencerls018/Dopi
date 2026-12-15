import crypto from "node:crypto";
import fs from 'node:fs';
import path from "node:path";
import { findNonHeaderSafeChar, isJsonRecord, nowIso, type JsonRecord } from "../jsonUtils";
import { imageTaskKindsForModel, type ImageTaskKind } from "./imageTaskKinds";
import { filterLibtvImageDirectory } from './libtvImageDirectory';
import { isCatalogVendorConnected } from '../shared/catalogVendorConnection';
import { sanitizeName } from "../projects/repository";
import { writeJsonFileAtomic } from "../jsonFile";
import { CATALOG_FILE, getSettingsRoot, readJson } from "../runtimePaths";
import { type ApiKeyRecord, decryptApiKeyRecord, isSafeStorageAvailable, makeApiKeyRecordFromPlain, cacheApiKeyRecords } from "./secrets";
import { humanizeModelKey } from "./modelLabel";
import { applyBuiltinSeeds, applySixhomeSeeds } from "./seedBuiltins";
import { migrateRelayImageEditProtocols } from "./relayImageEditMigration";
import { migrateRelayVideoImageToVideo } from "./relayVideoI2vMigration";
import { migrateRelayImageEditCapability, migrateRelayParamMaps } from "./relayLegacyMigrations";
import type { AiSdkProviderKind, BillingModelKind, CatalogState, HttpOperation, Mapping, Model, ProfileKind, Vendor } from "./types";
import { CURRENT_CATALOG_VERSION } from "./types";
import { applyModelEnabledChanges, type ModelEnabledChange } from './modelEnabledChanges';
import { projectRunningHubModelAccess } from './runninghubAccess';
import { resolveCatalogTextApi, textApiSelection } from './generalApiRuntime';
import { migrateDocumentedAdapters, migrateDocumentedParameterControls } from './documentedAdapterMigration';
import type { TextApiRef } from './textApiSelectionContract';

// 各版 relay 迁移各住独立模块（R9 分层：迁移与读写盘/事务无关）。这里只做接线 + 再导出，
// 测试与既有调用方按原路径 import 不变。
export { migrateRelayImageEditProtocols } from "./relayImageEditMigration";
export { migrateRelayVideoImageToVideo } from "./relayVideoI2vMigration";
export { migrateRelayImageEditCapability, migrateRelayParamMaps } from "./relayLegacyMigrations";

function catalogPath(): string {
  return path.join(getSettingsRoot(), CATALOG_FILE);
}

function defaultCatalog(): CatalogState {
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

export function readCatalog(): CatalogState {
  const parsed = readJson<CatalogState | null>(catalogPath(), null);
  if (!parsed) {
    const initial = defaultCatalog();
    writeCatalog(initial);
    return initial;
  }

  // The asynchronous keyring migration runs at startup before these synchronous readers.
  const migrated = migrateCatalogForward(parsed);
  // Pin the former effective default once, including the first text API on a fresh install.
  // Missing/disabled explicit choices are deliberately retained for an actionable error.
  if (!migrated.defaultTextModel && migrated.version <= CURRENT_CATALOG_VERSION) {
    const initial = textApiSelection(migrated).effective;
    if (initial) { migrated.defaultTextModel = initial; migrated.defaultTextModelSource = 'automatic'; writeCatalog(migrated); }
  }

  const apiKeysByVendor = migrated.apiKeysByVendor || {};
  return {
    ...migrated,
    vendors: migrated.vendors.map((vendor) => ({
      ...vendor,
      providerKind: normalizeProviderKind(vendor.providerKind),
      hasApiKey: Boolean(apiKeysByVendor[vendor.key]?.apiKey && apiKeysByVendor[vendor.key]?.enabled !== false),
    })),
    apiKeysByVendor,
  };
}

/**
 * 应用内置模型种子（内置档案：Seedance 等主流模型）。**app 启动时调一次**——
 * 不放进 readCatalog（那会在每次读取/测试里都触发，污染测试且多余）。幂等、存在即跳过，
 * 写盘只在新建或种子有变化时发生。
 */
export function ensureBuiltinModelSeeds(vendor?: "sixhome"): void {
  const current = readJson<CatalogState | null>(catalogPath(), null);
  const base = current ? migrateCatalogForward(current) : defaultCatalog();
  const apply = vendor === "sixhome" ? applySixhomeSeeds : applyBuiltinSeeds;
  const { state, changed } = apply(base, new Date().toISOString());
  if (!current || changed) writeCatalog(state);
}

/**
 * Convert one legacy mapping payload into a `{create, query}` pair, handling:
 *  - bare op: `{method, path, headers, body}` → treat as create
 *  - v2 envelope: `{version: "v2", create: {default: op}, query: {default: op}}`
 *    → unwrap both stages
 * Returns whatever is recognizable; the caller merges across rows.
 */
function extractLegacyStages(raw: unknown): { create?: HttpOperation; query?: HttpOperation; statusMapping?: Record<string, string[]> } {
  if (!isJsonRecord(raw)) return {};
  const out: { create?: HttpOperation; query?: HttpOperation; statusMapping?: Record<string, string[]> } = {};
  const opFrom = (v: unknown): HttpOperation | undefined => {
    if (!isJsonRecord(v)) return undefined;
    const inner = isJsonRecord(v.default) ? v.default : v;
    if (typeof inner.method === "string" && typeof inner.path === "string") return inner as unknown as HttpOperation;
    return undefined;
  };
  // Bare op first — a legacy {method, path, headers, body, query} row has its
  // own `query` field (HTTP query params), so envelope detection by the
  // presence of `raw.query` is wrong. Only unwrap an envelope when the marker
  // `version === "v2"` is present or `raw.create` is itself an op.
  if (typeof raw.method === "string" && typeof raw.path === "string") {
    out.create = raw as unknown as HttpOperation;
  } else if (raw.version === "v2" || opFrom(raw.create) || opFrom(raw.query)) {
    const c = opFrom(raw.create);
    const q = opFrom(raw.query);
    if (c) out.create = c;
    if (q) out.query = q;
    if (isJsonRecord(raw.status_mapping)) out.statusMapping = raw.status_mapping as Record<string, string[]>;
  }
  return out;
}

function normalizeLegacyMappings(rawMappings: unknown): Mapping[] {
  const list = Array.isArray(rawMappings) ? rawMappings : [];
  const grouped = new Map<string, Mapping>();
  for (const item of list) {
    if (!isJsonRecord(item)) continue;
    const vendorKey = String(item.vendorKey || "").trim();
    const taskKind = (item.taskKind as ProfileKind) || "chat";
    if (!vendorKey) continue;
    const key = `${vendorKey}|${taskKind}`;
    const existing = grouped.get(key);
    const name = String(item.name || "");
    const isQueryRow = /\bquery\b/i.test(name);
    const fromRequest = extractLegacyStages(item.requestMapping);
    const fromResponse = extractLegacyStages(item.responseMapping);
    // If the row's name says "query" but the legacy op landed in `create`,
    // promote it to `query` — those old rows stored a single op regardless of stage.
    const stages: { create?: HttpOperation; query?: HttpOperation; statusMapping?: Record<string, string[]> } = {};
    for (const stage of [fromRequest, fromResponse]) {
      if (stage.create && isQueryRow && !stage.query) {
        stages.query = stages.query || stage.create;
      } else {
        if (stage.create) stages.create = stages.create || stage.create;
        if (stage.query) stages.query = stages.query || stage.query;
      }
      if (stage.statusMapping) stages.statusMapping = { ...(stages.statusMapping || {}), ...stage.statusMapping };
    }
    const baseName = name.replace(/\s*\((create|query)\)\s*$/i, "").trim() || taskKind;
    const id = String(item.id || "").trim() || `mapping-${crypto.randomUUID()}`;
    const createdAt = String(item.createdAt || nowIso());
    if (!existing) {
      if (!stages.create && !stages.query) continue; // unsalvageable
      grouped.set(key, {
        id,
        vendorKey,
        taskKind,
        name: baseName,
        enabled: normalizeEnabled(item.enabled, true),
        create: stages.create || (stages.query as HttpOperation), // create is required; fall back if only query was salvageable
        ...(stages.query ? { query: stages.query } : {}),
        ...(stages.statusMapping ? { statusMapping: stages.statusMapping } : {}),
        createdAt,
        updatedAt: nowIso(),
      });
    } else {
      // Merge: keep first row's create, fill in query from any later row.
      if (!existing.query && stages.query) existing.query = stages.query;
      if (!existing.query && stages.create && isQueryRow) existing.query = stages.create;
      if (stages.statusMapping) existing.statusMapping = { ...(existing.statusMapping || {}), ...stages.statusMapping };
      existing.updatedAt = nowIso();
    }
  }
  return Array.from(grouped.values());
}

/**
 * In-place forward migration. Unknown future versions fall back to defaults.
 * Always returns a state at CURRENT_CATALOG_VERSION.
 */
function migrateCatalogForward(state: CatalogState): CatalogState {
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

/** Call after app.ready, before the first synchronous catalog consumer. */
export async function initializeCatalogKeys(upgradePlaintext = false): Promise<void> {
  const initial = readJson<CatalogState | null>(catalogPath(), null);
  const records = initial?.apiKeysByVendor || {};
  await cacheApiKeyRecords("catalog", Object.values(records));
  if (!upgradePlaintext || !initial || initial.version > CURRENT_CATALOG_VERSION) return;
  const legacy = Object.entries(records).filter(([, r]) => r?.apiKey && !isSessionMarker(r.vendorKey, r.apiKey) && (!r.enc || r.enc === "plain"));
  if (!legacy.length || !await isSafeStorageAvailable()) return;
  try {
    const updates = await Promise.all(legacy.map(async ([id, r]) => {
      const value = await makeApiKeyRecordFromPlain(r.apiKey, r.vendorKey, r.enabled, r.createdAt, r.updatedAt);
      return { id, original: r, value };
    }));
    // A second process may have changed settings while the OS keyring was busy.
    const current = readJson<CatalogState | null>(catalogPath(), null);
    if (!current || current.version > CURRENT_CATALOG_VERSION) return;
    let changed = false;
    for (const { id, original, value } of updates) {
      const rec = current.apiKeysByVendor?.[id];
      if (rec?.apiKey !== original.apiKey || rec.enc !== original.enc) continue;
      const encrypted = value.apiKey;
      Object.assign(value, rec, { apiKey: encrypted, enc: "safeStorage" });
      current.apiKeysByVendor[id] = value;
      changed = true;
    }
    if (changed) writeCatalog(current);
  } catch {
    console.warn("[catalog] 旧密钥暂未升级，已保留原配置。");
  }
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

function writeCatalog(state: CatalogState): CatalogState {
  const diskVersion = onDiskCatalogVersion();
  if (diskVersion != null && diskVersion > CURRENT_CATALOG_VERSION) {
    throw new Error(
      `[catalog] refusing to write: on-disk version ${diskVersion} > app version ${CURRENT_CATALOG_VERSION} (read-only to avoid silent downgrade). Update the app to edit this catalog.`,
    );
  }
  writeJsonFileAtomic(catalogPath(), state);
  void cacheApiKeyRecords("catalog", Object.values(state.apiKeysByVendor || {}));
  return state;
}

export function setDefaultTextApi(ref: TextApiRef & { reasoningEffort?: string }, applyToBots = false): void {
  const state = readCatalog();
  if (!resolveCatalogTextApi(state, ref)) throw new Error('所选文本 API 不可用，请检查模型、平台开关和密钥');
  writeCatalog({ ...state, defaultTextModel: { vendorKey: ref.vendorKey, modelKey: ref.modelKey }, defaultTextModelSource: 'user',
    ...(ref.reasoningEffort !== undefined ? { defaultTextReasoningEffort: ref.reasoningEffort } : {}),
    ...(applyToBots ? { botModelRevision: (state.botModelRevision || 0) + 1 } : {}) });
}

/** Import old renderer-only preferences once; never undo a choice made in the new settings. */
export function migrateLegacyDefaultTextApi(ref: TextApiRef): void {
  const state = readCatalog();
  if (state.legacyTextApiMigrated || state.defaultTextModelSource === 'user') return;
  writeCatalog({ ...state, defaultTextModel: ref, defaultTextModelSource: 'user', legacyTextApiMigrated: true });
}

function normalizeEnabled(value: unknown, fallback = true): boolean {
  return typeof value === "boolean" ? value : fallback;
}

export function normalizeProviderKind(value: unknown, fallback: AiSdkProviderKind = "openai-compatible"): AiSdkProviderKind {
  return value === "anthropic" || value === "openai-compatible" || value === "openai-responses" ? value : fallback;
}

function filterByParams<T extends { vendorKey?: string; kind?: BillingModelKind; enabled?: boolean; taskKind?: ProfileKind }>(
  items: T[],
  params: unknown,
): T[] {
  if (!params || typeof params !== "object") return items;
  const raw = params as JsonRecord;
  return items.filter((item) => {
    if (typeof raw.vendorKey === "string" && item.vendorKey !== raw.vendorKey) return false;
    if (typeof raw.kind === "string" && item.kind !== raw.kind) return false;
    if (typeof raw.taskKind === "string" && item.taskKind !== raw.taskKind) return false;
    if (typeof raw.enabled === "boolean" && item.enabled !== raw.enabled) return false;
    return true;
  });
}

export function listModelCatalogVendors(): Vendor[] {
  return readCatalog().vendors;
}

export function listModelCatalogModels(params?: unknown): Array<Model & {imageTaskKinds?:ImageTaskKind[]}> {
  const state=readCatalog();
  const models=filterByParams(projectRunningHubModelAccess(state), params);
  if (!isJsonRecord(params) || params.includeImageTaskKinds!==true) return models;
  const vendors=new Set(state.vendors.filter(isCatalogVendorConnected).map(v=>v.key));
  return filterLibtvImageDirectory(models,state).map(model=>model.kind==='image' ? {...model,imageTaskKinds:vendors.has(model.vendorKey) ? imageTaskKindsForModel(model,state.mappings) : []} : model);
}

export function listModelCatalogMappings(params?: unknown): Mapping[] {
  return filterByParams(readCatalog().mappings, params);
}

/**
 * Resolve the onboarding doc-reader LLM from a configured **text** model in the
 * catalog — i.e. the model the user already added (e.g. dm-fox GPT-5.5). This is
 * the product source of truth: it works identically in dev and a packaged app,
 * with no env vars / no `.secrets`. The key is decrypted here in main and never
 * leaves the process. Returns null when no usable text model is configured (the
 * caller then surfaces a "add a text model first" message). Bearer/none-auth
 * vendors only — query/x-api-key auth isn't a chat-completions shape.
 */
export function resolveOnboardingAgentFromCatalog():
  | {
      providerKind: AiSdkProviderKind;
      baseUrl: string;
      modelId: string;
      apiKey: string;
      extraHeaders?: Record<string, string>;
    }
  | null {
  const state = readCatalog();
  for (const model of state.models) {
    if (model.kind !== "text" || !model.enabled) continue;
    const vendor = state.vendors.find((v) => v.key === model.vendorKey && v.enabled);
    if (!vendor || !vendor.baseUrlHint) continue;
    const apiKey = decryptApiKeyRecord(state.apiKeysByVendor[vendor.key]);
    if (!apiKey) continue;
    const extraHeaders = extractVendorExtraHeaders(vendor);
    return {
      providerKind: normalizeProviderKind(vendor.providerKind),
      baseUrl: vendor.baseUrlHint,
      modelId: model.modelKey,
      apiKey,
      ...(extraHeaders ? { extraHeaders } : {}),
    };
  }
  return null;
}

export function getModelCatalogHealth(): unknown {
  const state = readCatalog();
  const enabledVendors = state.vendors.filter((vendor) => vendor.enabled);
  const enabledModels = projectRunningHubModelAccess(state).filter((model) => model.enabled);
  const enabledApiKeys = Object.values(state.apiKeysByVendor).filter((key) => key.enabled && key.apiKey).length;
  const executableModels = enabledModels.filter((model) => {
    const vendor = state.vendors.find((item) => item.key === model.vendorKey);
    const apiKey = state.apiKeysByVendor[model.vendorKey];
    return Boolean(vendor?.enabled && (vendor.authType === "none" || (apiKey?.enabled && apiKey.apiKey)));
  });
  const byKind = (["text", "image", "video", "audio"] as BillingModelKind[]).map((kind) => ({
    kind,
    enabledModels: enabledModels.filter((model) => model.kind === kind).length,
    executableModels: executableModels.filter((model) => model.kind === kind).length,
  }));
  const issues = [];
  if (state.vendors.length === 0 || state.models.length === 0) {
    issues.push({ code: "catalog_empty", severity: "error", message: "Local model catalog is empty" });
  }
  for (const model of enabledModels) {
    const vendor = state.vendors.find((item) => item.key === model.vendorKey);
    const apiKey = state.apiKeysByVendor[model.vendorKey];
    if (!vendor?.enabled) {
      issues.push({ code: "vendor_disabled", severity: "error", message: `Vendor disabled: ${model.vendorKey}`, vendorKey: model.vendorKey, modelKey: model.modelKey, kind: model.kind });
    } else if (vendor.authType !== "none" && !apiKey?.apiKey) {
      issues.push({ code: "vendor_api_key_missing", severity: "error", message: `API key missing: ${model.vendorKey}`, vendorKey: model.vendorKey, modelKey: model.modelKey, kind: model.kind });
    }
  }
  return {
    ok: issues.every((issue) => issue.severity !== "error"),
    counts: {
      vendors: state.vendors.length,
      enabledVendors: enabledVendors.length,
      models: state.models.length,
      enabledModels: enabledModels.length,
      mappings: state.mappings.length,
      enabledMappings: state.mappings.filter((mapping) => mapping.enabled).length,
      enabledApiKeys,
    },
    byKind,
    issues,
  };
}

function catalogVendorKey(raw: JsonRecord): string {
  return sanitizeName(raw.key, "").toLowerCase().replace(/\s+/g, "-");
}

/**
 * 纯函数:把一次 vendor upsert 应用到**内存中的** state(原地改 state.vendors),返回产出的 vendor。
 * 不读盘不写盘——读盘/写盘归调用方。事务化导入(importModelCatalogPackage)与单条公开 upsert
 * 共用它,避免两份合并逻辑漂移(P1)。
 */
function applyVendorUpsert(state: CatalogState, payload: unknown): Vendor {
  const raw = payload as JsonRecord;
  const key = catalogVendorKey(raw);
  if (!key) throw new Error("vendor key is required");
  const existing = state.vendors.find((vendor) => vendor.key === key);
  const t = nowIso();
  const vendor: Vendor = {
    key,
    name: String(raw.name || existing?.name || key).trim(),
    enabled: normalizeEnabled(raw.enabled, existing?.enabled ?? true),
    hasApiKey: existing?.hasApiKey ?? false,
    baseUrlHint: typeof raw.baseUrlHint === "string" ? raw.baseUrlHint.trim() || null : existing?.baseUrlHint ?? null,
    authType: (raw.authType as Vendor["authType"]) || existing?.authType || "bearer",
    authHeader: typeof raw.authHeader === "string" ? raw.authHeader.trim() || null : existing?.authHeader ?? null,
    authQueryParam: typeof raw.authQueryParam === "string" ? raw.authQueryParam.trim() || null : existing?.authQueryParam ?? null,
    providerKind: normalizeProviderKind(raw.providerKind, existing?.providerKind ?? "openai-compatible"),
    meta: raw.meta ?? existing?.meta,
    createdAt: existing?.createdAt || t,
    updatedAt: t,
  };
  state.vendors = [vendor, ...state.vendors.filter((item) => item.key !== key)];
  return vendor;
}

export function upsertModelCatalogVendor(payload: unknown): Vendor {
  const state = readCatalog();
  const vendor = applyVendorUpsert(state, payload);
  writeCatalog(state);
  return { ...vendor, hasApiKey: Boolean(state.apiKeysByVendor[vendor.key]?.apiKey) };
}

// A delayed keyring response must not undo a subsequent edit or disconnect.
const pendingKeySaves = new Map<string, symbol>();

export function deleteModelCatalogVendor(key: string): void {
  pendingKeySaves.delete(key);
  const state = readCatalog();
  state.vendors = state.vendors.filter((vendor) => vendor.key !== key);
  state.models = state.models.filter((model) => model.vendorKey !== key);
  state.mappings = state.mappings.filter((mapping) => mapping.vendorKey !== key);
  delete state.apiKeysByVendor[key];
  writeCatalog(state);
}

// These fixed, public flags indicate a signed-in browser partition. No user
// token is present, and cookie-only login works without a desktop keyring.
function isSessionMarker(vendorKey: string, value: string): boolean {
  return (vendorKey === "sixhome" && value === "sixhome-session")
    || (vendorKey === "dreamina" && value === "dreamina-session")
    || (vendorKey === "libtv-live" && value === "libtv-session");
}

/** Finish OS encryption before starting a synchronous read/modify/write. */
export async function prepareCatalogApiKey(vendorKey: string, payload: unknown): Promise<ApiKeyRecord> {
  const key = String(vendorKey || "").trim();
  const apiKey = String((payload as JsonRecord)?.apiKey || "").trim();
  if (!key) throw new Error("vendor key is required");
  if (!apiKey) throw new Error("api key is required");
  // 根因守门：密钥含中文/全角/控制字符 → 拼进 HTTP 头后 fetch 直接抛 ByteString 错
  // （见 findNonHeaderSafeChar）。在唯一写入口就拦掉，污染密钥永远存不进钥匙串。
  const illegal = findNonHeaderSafeChar(apiKey);
  if (illegal) {
    throw new Error(
      `API Key 含非法字符（第 ${illegal.index + 1} 位「${illegal.char}」，码点 ${illegal.code}）——密钥应为纯英文/数字，常见原因是误把中文或全角字符粘了进来，请重新粘贴。`,
    );
  }
  const t = nowIso();
  const enabled = normalizeEnabled((payload as JsonRecord)?.enabled, true);
  if (isSessionMarker(key, apiKey)) return { vendorKey: key, apiKey, enc: "plain", enabled, createdAt: t, updatedAt: t };
  return makeApiKeyRecordFromPlain(apiKey, key, enabled, t, t);
}

function applyApiKeyUpsert(state: CatalogState, record: ApiKeyRecord): void {
  const existing = state.apiKeysByVendor[record.vendorKey];
  record.createdAt = existing?.createdAt || record.createdAt;
  state.apiKeysByVendor[record.vendorKey] = record;
}

export async function upsertModelCatalogVendorApiKey(vendorKey: string, payload: unknown): Promise<unknown> {
  const key = String(vendorKey || "").trim();
  const operation = Symbol();
  pendingKeySaves.set(key, operation);
  try {
    const prepared = await prepareCatalogApiKey(key, payload);
    if (pendingKeySaves.get(key) !== operation) throw new Error("密钥设置已更改，本次保存已取消。");
    const state = readCatalog();
    applyApiKeyUpsert(state, prepared);
    writeCatalog(state);
    const { enabled, createdAt, updatedAt } = prepared;
    return { vendorKey: key, hasApiKey: true, enabled, createdAt, updatedAt };
  } finally {
    if (pendingKeySaves.get(key) === operation) pendingKeySaves.delete(key);
  }
}

export function clearModelCatalogVendorApiKey(vendorKey: string): unknown {
  const state = readCatalog();
  const key = String(vendorKey || "").trim();
  const t = nowIso();
  pendingKeySaves.delete(key);
  delete state.apiKeysByVendor[key];
  writeCatalog(state);
  return { vendorKey: key, hasApiKey: false, enabled: false, createdAt: t, updatedAt: t };
}

/** 纯函数:把一次 model upsert 应用到内存 state(原地改 state.models)。见 applyVendorUpsert 同理。 */
/** customCall 三态归一：undefined=保留既有；null=删除；{script} 非空=覆写（空串脚本视同删除）。 */
function normalizeCustomCall(
  raw: unknown,
  existing: Model["customCall"] | undefined,
): Model["customCall"] | undefined {
  if (raw === null) return undefined;
  if (raw === undefined) return existing;
  const script = isJsonRecord(raw) && typeof raw.script === "string" ? raw.script.trim() : "";
  if (!script) return undefined;
  return { script, updatedAt: nowIso() };
}

function applyModelUpsert(state: CatalogState, payload: unknown): Model {
  const raw = payload as JsonRecord;
  const modelKey = String(raw.modelKey || "").trim();
  const vendorKey = String(raw.vendorKey || "").trim();
  if (!modelKey || !vendorKey) throw new Error("modelKey and vendorKey are required");
  const existing = state.models.find((model) => model.vendorKey === vendorKey && model.modelKey === modelKey);
  const t = nowIso();
  const customCall = normalizeCustomCall(raw.customCall, existing?.customCall);
  const model: Model = {
    modelKey,
    vendorKey,
    modelAlias: typeof raw.modelAlias === "string" ? raw.modelAlias.trim() || null : existing?.modelAlias ?? null,
    // 显示名兜底不落裸 id（审计 A13）：没给 labelZh 时人话化 modelKey 排版。
    labelZh: String(raw.labelZh || existing?.labelZh || "").trim() || humanizeModelKey(modelKey),
    kind: (raw.kind as BillingModelKind) || existing?.kind || "text",
    enabled: normalizeEnabled(raw.enabled, existing?.enabled ?? true),
    meta: raw.meta ?? existing?.meta,
    pricing: raw.pricing as Model["pricing"] || existing?.pricing,
    onboarding: (raw.onboarding as Model["onboarding"]) ?? existing?.onboarding,
    // 自定义调用脚本三态：undefined=保留既有（拉取/重接入流程不 clobber 用户脚本）；
    // null=显式删除（编辑器「删除脚本恢复默认」）；对象=覆写。
    ...(customCall ? { customCall } : {}),
    createdAt: existing?.createdAt || t,
    updatedAt: t,
  };
  state.models = [model, ...state.models.filter((item) => !(item.vendorKey === vendorKey && item.modelKey === modelKey))];
  return model;
}

export function upsertModelCatalogModel(payload: unknown): Model {
  const state = readCatalog();
  const model = applyModelUpsert(state, payload);
  writeCatalog(state);
  return model;
}

/** One atomic write for an entire selection; preserve metadata, mappings and list order. */
export function setModelCatalogModelsEnabled(payload: unknown): ModelEnabledChange[] {
  const state = readCatalog();
  const changes = applyModelEnabledChanges(state, payload, nowIso());
  if (changes.length) writeCatalog(state);
  return changes;
}

export function deleteModelCatalogModel(vendorKey: string, modelKey: string): void {
  const state = readCatalog();
  state.models = state.models.filter((model) => !(model.vendorKey === vendorKey && model.modelKey === modelKey));
  state.mappings = state.mappings.filter((mapping) => !(mapping.vendorKey === vendorKey && mapping.modelKey === modelKey));
  writeCatalog(state);
}

/**
 * 批量删除：一次 read/write 删掉多行（用户群反馈 462 个自定义模型只能逐个删=鸡肋）。
 * 逐行调 deleteModelCatalogModel 会是 N 次同步 read+writeAtomic 循环；这里合成一次，避免大目录时卡顿。
 */
export function deleteModelCatalogModels(targets: Array<{ vendorKey: string; modelKey: string }>): void {
  const list = Array.isArray(targets) ? targets : [];
  if (list.length === 0) return;
  const keySet = new Set(list.map((t) => `${String(t?.vendorKey ?? "")} ${String(t?.modelKey ?? "")}`));
  const state = readCatalog();
  state.models = state.models.filter((model) => !keySet.has(`${model.vendorKey} ${model.modelKey}`));
  state.mappings = state.mappings.filter((mapping) => !mapping.modelKey || !keySet.has(`${mapping.vendorKey} ${mapping.modelKey}`));
  writeCatalog(state);
}

/** 纯函数:把一次 mapping upsert 应用到内存 state(原地改 state.mappings)。见 applyVendorUpsert 同理。 */
function applyMappingUpsert(state: CatalogState, payload: unknown): Mapping {
  const raw = payload as JsonRecord;
  const vendorKey = String(raw.vendorKey || "").trim();
  const taskKind = (raw.taskKind as ProfileKind) || "chat";
  if (!vendorKey) throw new Error("vendorKey is required");
  // 可选 modelKey：把 mapping 绑到特定模型。本地 ComfyUI 导入的每条 workflow 各一 mapping——同 vendor 同 taskKind
  // 靠 modelKey 区分、不互相覆盖（selectTaskMapping：精确 modelKey > generic）。缺省=generic 桶模板（老行为不变）。
  const modelKey = typeof raw.modelKey === "string" && raw.modelKey.trim() ? raw.modelKey.trim() : undefined;
  // 定位既有行：给了 id 按 id；否则按 (vendor, taskKind, modelKey)——让调用方无需追 id 也能精确 upsert，
  // 且带 modelKey 的与 generic 的、以及不同 modelKey 的互不覆盖。
  const existing = state.mappings.find((m) =>
    raw.id ? m.id === raw.id : m.vendorKey === vendorKey && m.taskKind === taskKind && (m.modelKey || undefined) === modelKey,
  );
  const id = String(raw.id || existing?.id || `mapping-${crypto.randomUUID()}`);
  const t = nowIso();
  // Accept new shape (create/query) directly, or legacy {requestMapping,...}
  // (e.g. via the unchanged import path) and normalize on the way in.
  const legacy = extractLegacyStages(raw.requestMapping ?? raw.requestProfile);
  const legacyResp = extractLegacyStages(raw.responseMapping);
  const create = (raw.create as HttpOperation | undefined) || legacy.create || legacyResp.create || existing?.create;
  const query = (raw.query as HttpOperation | undefined) || legacy.query || legacyResp.query || existing?.query;
  if (!create) throw new Error("create operation is required (method + path)");
  const mapping: Mapping = {
    id,
    vendorKey,
    taskKind,
    ...(modelKey ? { modelKey } : {}),
    name: String(raw.name || existing?.name || taskKind).trim(),
    enabled: normalizeEnabled(raw.enabled, existing?.enabled ?? true),
    create,
    ...(query ? { query } : {}),
    ...(raw.statusMapping || legacy.statusMapping || existing?.statusMapping
      ? { statusMapping: (raw.statusMapping as Record<string, string[]>) || legacy.statusMapping || existing?.statusMapping }
      : {}),
    createdAt: existing?.createdAt || t,
    updatedAt: t,
  };
  state.mappings = [mapping, ...state.mappings.filter((item) => item.id !== id)];
  return mapping;
}

export function upsertModelCatalogMapping(payload: unknown): Mapping {
  const state = readCatalog();
  const mapping = applyMappingUpsert(state, payload);
  writeCatalog(state);
  return mapping;
}

export function deleteModelCatalogMapping(id: string): void {
  const state = readCatalog();
  state.mappings = state.mappings.filter((mapping) => mapping.id !== id);
  writeCatalog(state);
}

export function exportModelCatalogPackage(params?: unknown): unknown {
  const state = readCatalog();
  const includeApiKeys = Boolean((params as JsonRecord | undefined)?.includeApiKeys);
  return {
    version: "desktop-local-v1",
    exportedAt: nowIso(),
    vendors: state.vendors.map((vendor) => ({
      vendor,
      // Export carries plaintext keys for portability; re-import will re-encrypt on the target machine.
      ...(includeApiKeys && state.apiKeysByVendor[vendor.key]?.apiKey
        ? { apiKey: { apiKey: decryptApiKeyRecord(state.apiKeysByVendor[vendor.key]), enabled: state.apiKeysByVendor[vendor.key].enabled } }
        : {}),
      models: state.models.filter((model) => model.vendorKey === vendor.key),
      mappings: state.mappings.filter((mapping) => mapping.vendorKey === vendor.key),
    })),
  };
}

/**
 * 事务化导入（P2·根治半成品）：整包先在**一份内存 state** 上逐项应用 + 校验，全部成功才
 * `writeCatalog` 一次性落盘；任一 bundle 抛错则**整体不写**——磁盘保持导入前原样，绝不留下
 * 「vendor 写了但它的 model 校验失败」这类不可用的半接入空壳。失败原因汇进 errors 返回。
 *
 * 为什么是「全有或全无」而非「跳过坏的、留下好的」：一个 bundle 内部就是 vendor+key+model+mapping
 * 的整体，单条 upsert 立即落盘才会产生中途半截态。把写盘收敛到唯一 choke point（事务边界），
 * 这类 bug 整类消失，而不是逐 upsert 补偿。`apply*` 纯函数与单条公开 upsert 共用（无第二份逻辑）。
 */
export async function importModelCatalogPackage(payload: unknown): Promise<unknown> {
  const raw = payload as { vendors?: Array<{ vendor?: unknown; apiKey?: unknown; models?: unknown[]; mappings?: unknown[] }> };
  let state: CatalogState;
  let vendors = 0;
  let models = 0;
  let mappings = 0;
  try {
    const bundles = raw.vendors || [];
    const keys = await Promise.all(bundles.map(bundle => {
      const payload = bundle.apiKey as JsonRecord | undefined;
      if (!payload?.apiKey) return null;
      const key = catalogVendorKey(bundle.vendor as JsonRecord);
      return prepareCatalogApiKey(key, payload);
    }));
    state = readCatalog();
    for (const [i, bundle] of bundles.entries()) {
      const vendor = applyVendorUpsert(state, bundle.vendor);
      vendors += 1;
      const prepared = keys[i];
      if (prepared) applyApiKeyUpsert(state, prepared);
      for (const model of bundle.models || []) {
        applyModelUpsert(state, { ...(model as JsonRecord), vendorKey: (model as JsonRecord).vendorKey || vendor.key });
        models += 1;
      }
      for (const mapping of bundle.mappings || []) {
        applyMappingUpsert(state, { ...(mapping as JsonRecord), vendorKey: (mapping as JsonRecord).vendorKey || vendor.key });
        mappings += 1;
      }
    }
  } catch (error) {
    // 整体回滚：不写盘（磁盘还是导入前的 state），返回 0 计数 + 清晰错误。
    return { imported: { vendors: 0, models: 0, mappings: 0 }, errors: [error instanceof Error ? error.message : String(error)] };
  }
  // 全部成功 → 一次性提交。空包也安全（无变更则写回等值 state）。
  writeCatalog(state);
  return { imported: { vendors, models, mappings }, errors: [] };
}

export type CatalogMutation = {
  upsertVendor: (payload: unknown) => Vendor;
  upsertApiKey: (record: ApiKeyRecord) => void;
  upsertModel: (payload: unknown) => Model;
  upsertMapping: (payload: unknown) => Mapping;
  deleteModelMappings: (vendorKey: string, modelKey: string) => void;
};

/**
 * 单次「读-改-写」事务（P2·根治多步落盘留半截）：读一份内存 state，把 apply* 暴露给 fn 在其上
 * 攒齐，fn 正常返回才一次性 writeCatalog；fn 抛错则整体不写（磁盘保持原样）。与
 * importModelCatalogPackage 共用同一套「全有或全无」边界——单条手动接入（commitOnboardedModelToCatalog
 * 的 vendor+key+model+mapping 四步）复用它，不再四次独立落盘、不再留「vendor 写了 model 没写成」的半接入空壳。
 */
export function mutateCatalog<T>(fn: (tx: CatalogMutation) => T): T {
  const state = readCatalog();
  const tx: CatalogMutation = {
    upsertVendor: (payload) => applyVendorUpsert(state, payload),
    upsertApiKey: record => applyApiKeyUpsert(state, record),
    upsertModel: (payload) => applyModelUpsert(state, payload),
    upsertMapping: (payload) => applyMappingUpsert(state, payload),
    deleteModelMappings: (vendorKey, modelKey) => {
      state.mappings = state.mappings.filter((mapping) => !(mapping.vendorKey === vendorKey && mapping.modelKey === modelKey));
    },
  };
  const result = fn(tx);
  writeCatalog(state);
  return result;
}

/**
 * Read user-supplied custom request headers off a vendor. Stored under
 * `vendor.meta.extraHeaders` (a string→string map) by the manual-entry form so
 * relay/proxy gateways that need an extra auth header work without us hardcoding
 * per-provider knowledge. Returns undefined when none are set.
 */
export function extractVendorExtraHeaders(vendor: Vendor): Record<string, string> | undefined {
  const meta = vendor.meta as JsonRecord | undefined;
  const raw = meta?.extraHeaders;
  if (!raw || typeof raw !== "object") return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const k = String(key || "").trim();
    const v = String(value ?? "").trim();
    if (k && v) out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

import fs from "node:fs";
import path from "node:path";
import { getSettingsRoot } from "../settings/settingsRoot";
import { writeJsonFileAtomic } from "../jsonFile";
import { decryptApiKeyRecord, makeApiKeyRecordFromPlain, cacheApiKeyRecords, type ApiKeyRecord } from "../catalog/secrets";
import { resolveCatalogTextApi, resolveGeneralApiRuntimeWithCatalog, textApiSelection } from "../catalog/generalApiRuntime";
import { endpoint } from "../vendorEndpoint";
import { CURRENT_CATALOG_VERSION, type CatalogState } from "../catalog/types";
import type { MusicSettings, MusicSettingsUpdate, MusicSettingsView } from "./musicContract";
import { musicExecutionSelection } from './musicExecutionSelection';

type StoredSettings = MusicSettings & {
  version: 2;
  analysisKeyRecord?: ApiKeyRecord;
  elevenLabsKeyRecord?: ApiKeyRecord;
  freesoundKeyRecord?: ApiKeyRecord;
};
const settingsFile = () => path.join(getSettingsRoot(), "music-settings.json");
const clean = (value: unknown) => typeof value === "string" ? value.trim() : "";
const keyValue = (record?: ApiKeyRecord) => record?.enabled === false ? "" : decryptApiKeyRecord(record);

// Read-only: the companion must never migrate or write the shared catalog.
export function readMusicCatalog(strict = false): CatalogState {
  try {
    const data: CatalogState | null = JSON.parse(fs.readFileSync(path.join(getSettingsRoot(), "model-catalog.json"), "utf8"));
    // Startup resolves old analysisModelKey references before the main catalog is ready.
    if (Array.isArray(data?.models) && data.models.every(m => typeof m?.modelKey === "string") &&
        Array.isArray(data.vendors) && data.vendors.every(v => typeof v?.key === "string")) {
      const keys = data.apiKeysByVendor;
      return { ...data, apiKeysByVendor: keys && typeof keys === "object" && !Array.isArray(keys) ? keys : {} };
    }
  } catch { /* Missing or unreadable. The next read can recover without touching either file. */ }
  if (strict) throw new Error("无法确认当前 ElevenLabs 通道，请返回主软件检查音乐设置。");
  return { version: CURRENT_CATALOG_VERSION, vendors: [], models: [], mappings: [], apiKeysByVendor: {} };
}
function publicSettings(value: Partial<MusicSettings>): MusicSettings {
  return {
    analysisExecution: musicExecutionSelection(value),
    analysisApiMode: value.analysisApiMode === "custom" || value.analysisApiMode === "catalog" ? value.analysisApiMode : "general",
    ...(value.analysisSource && typeof value.analysisSource === 'object' ? { analysisSource: {
      vendorKey: clean(value.analysisSource.vendorKey), modelKey: clean(value.analysisSource.modelKey),
      ...(clean(value.analysisSource.nativeModel) ? { nativeModel: clean(value.analysisSource.nativeModel) } : {}),
    } } : {}),
    analysisApiType: value.analysisApiType === "anthropic" || value.analysisApiType === "openai-responses"
      ? value.analysisApiType : "openai-compatible",
    analysisBaseUrl: clean(value.analysisBaseUrl),
    analysisModel: clean(value.analysisModel),
    musicModel: typeof value.musicModel === 'string' && /^music_[\w.-]+$/.test(value.musicModel) ? value.musicModel : 'music_v2',
  };
}
function readStored(): { stored: StoredSettings; legacyExternalCredentials: boolean } {
  let value: Partial<StoredSettings> & { analysisModelKey?: string; musicVendorKey?: string; freesoundVendorKey?: string } = {};
  try { value = JSON.parse(fs.readFileSync(settingsFile(), "utf8")) || {}; } catch { /* first use */ }
  // Preserve a previously explicit analysis override as a separate custom API.
  if (value.version !== 2 && value.analysisModelKey) {
    const state = readMusicCatalog();
    const model = state.models.find((m) => m.modelKey === value.analysisModelKey && m.kind === "text" && m.enabled);
    const vendor = state.vendors.find((v) => v.key === model?.vendorKey && v.enabled);
    value = {
      ...value, analysisApiMode: "custom", analysisApiType: vendor?.providerKind,
      analysisBaseUrl: vendor?.baseUrlHint || "", analysisModel: model?.modelAlias || model?.modelKey || "",
      analysisKeyRecord: vendor ? state.apiKeysByVendor[vendor.key] : undefined,
    };
  }
  return {
    stored: {
      ...publicSettings(value), version: 2,
      analysisKeyRecord: value.analysisKeyRecord,
      elevenLabsKeyRecord: value.elevenLabsKeyRecord,
      freesoundKeyRecord: value.freesoundKeyRecord,
    },
    // Old arbitrary vendor references are never treated as external service keys.
    legacyExternalCredentials: Boolean(value.musicVendorKey || value.freesoundVendorKey),
  };
}
export function readMusicSettings(): MusicSettings {
  return publicSettings(readStored().stored);
}
export function hasMusicAnalysisCredential(): boolean {
  return !!readStored().stored.analysisKeyRecord?.apiKey?.trim();
}
/** Internal main-process import only; never expose this record through IPC. */
export function readMusicCatalogCredential(): ApiKeyRecord | undefined {
  return readStored().stored.elevenLabsKeyRecord;
}
function validateBaseUrl(base: string): void {
  let url: URL;
  try { url = new URL(base); } catch { throw new Error("剧本分析 API 地址必须是完整的 HTTP 或 HTTPS 地址。"); }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new Error("剧本分析 API 地址须使用 HTTP 或 HTTPS，且不能包含账号、密钥、查询参数或片段。");
}
function loadMusicKeys(stored: StoredSettings): Promise<void> {
  return cacheApiKeyRecords("music", [stored.analysisKeyRecord, stored.elevenLabsKeyRecord, stored.freesoundKeyRecord]);
}

export function initializeMusicKeys(): Promise<void> {
  return loadMusicKeys(readStored().stored);
}

// A second save that omits a key must see the result of the first OS encryption.
let pendingSave = Promise.resolve();
export function saveMusicSettings(raw: MusicSettingsUpdate, afterWrite?: (previous?: ApiKeyRecord) => Promise<void>): Promise<MusicSettingsView> {
  const result = pendingSave.then(async () => {
    const previous = await writeMusicSettings(raw);
    await afterWrite?.(previous);
    return musicSettingsView();
  });
  pendingSave = result.then(() => undefined, () => undefined);
  return result;
}

async function writeMusicSettings(raw: MusicSettingsUpdate): Promise<ApiKeyRecord | undefined> {
  const previous = readStored().stored;
  const settings = publicSettings(raw || {});
  if (settings.analysisBaseUrl) validateBaseUrl(settings.analysisBaseUrl);
  if (typeof raw?.musicModel !== 'string' || !/^music_[\w.-]+$/.test(raw.musicModel))
    throw new Error("请选择 ElevenLabs 提供的音乐生成版本。");
  const saveKey = async (value: unknown, previousKey: ApiKeyRecord | undefined, service: string) => {
    if (value === undefined && (!previousKey || previousKey.enc === "safeStorage" || !keyValue(previousKey))) return previousKey;
    if (value === undefined) value = keyValue(previousKey);
    if (typeof value !== "string" || value.length > 4096) throw new Error(`${service} API Key 格式不正确。`);
    const plain = value.trim();
    if (!plain) return undefined;
    const now = new Date().toISOString();
    return makeApiKeyRecordFromPlain(plain, service, true, previousKey?.createdAt || now, now);
  };
  const [analysisKeyRecord, elevenLabsKeyRecord, freesoundKeyRecord] = await Promise.all([
    saveKey(raw.analysisApiKey, previous.analysisKeyRecord, "music-analysis"),
    saveKey(raw.elevenLabsApiKey, previous.elevenLabsKeyRecord, "elevenlabs-music"),
    saveKey(raw.freesoundApiKey, previous.freesoundKeyRecord, "freesound"),
  ]);
  const stored: StoredSettings = { ...settings, version: 2, analysisKeyRecord, elevenLabsKeyRecord, freesoundKeyRecord };
  writeJsonFileAtomic(settingsFile(), stored);
  await loadMusicKeys(stored);
  return previous.elevenLabsKeyRecord;
}
export function musicSettingsView(): MusicSettingsView {
  const { stored, legacyExternalCredentials } = readStored();
  let general: ReturnType<typeof resolveGeneralApiRuntimeWithCatalog> = null;
  let analysisStatus = '';
  if (musicExecutionSelection(stored).mode === 'hermes') {
    try { general = resolveGeneralApiRuntimeWithCatalog(readMusicCatalog); }
    catch (error) { analysisStatus = error instanceof Error ? error.message : 'Hermes 模型配置读取失败'; }
  }
  return {
    settings: publicSettings(stored),
    generalApi: general ? { model: general.model, baseUrl: general.baseUrl } : null,
    hasAnalysisApiKey: Boolean(keyValue(stored.analysisKeyRecord)),
    hasElevenLabsApiKey: Boolean(keyValue(stored.elevenLabsKeyRecord)),
    hasFreesoundApiKey: Boolean(keyValue(stored.freesoundKeyRecord)),
    legacyExternalCredentials,
    ...(analysisStatus ? { analysisStatus } : {}),
  };
}
export function musicCredentials(kind: "analysis" | "music" | "freesound") {
  const prefs = readStored().stored;
  if (kind === "music") {
    const apiKey = keyValue(prefs.elevenLabsKeyRecord);
    if (!apiKey) throw new Error("请在主软件「设置 → 音乐」登录 ElevenLabs 官网获取并填写 ElevenLabs API Key。");
    return { apiKey, endpoint: "https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128", model: prefs.musicModel };
  }
  if (kind === "freesound") {
    const apiKey = keyValue(prefs.freesoundKeyRecord);
    if (!apiKey) throw new Error("请在主软件「设置 → 音乐」打开 Freesound 凭证申请页，填写该网站的 API Key；也可打开网站手动挑选。");
    return { apiKey, endpoint: "https://freesound.org/apiv2/search/text/", model: "" };
  }
  const state = readMusicCatalog();
  const selected = prefs.analysisApiMode === 'catalog' ? prefs.analysisSource : textApiSelection(state).effective;
  const general = prefs.analysisApiMode === "general" ? resolveGeneralApiRuntimeWithCatalog(() => state)
    : prefs.analysisApiMode === 'catalog' && selected ? resolveCatalogTextApi(state, selected) : null;
  const apiKey = general?.apiKey || (prefs.analysisApiMode === "custom" ? keyValue(prefs.analysisKeyRecord) : "");
  const baseUrl = general?.baseUrl || (prefs.analysisApiMode === "custom" ? prefs.analysisBaseUrl : "");
  const model = general?.model || (prefs.analysisApiMode === "custom" ? prefs.analysisModel : "");
  const protocol = general ? general.apiType || (general.provider === "anthropic" ? "anthropic" : "openai-compatible")
    : prefs.analysisApiType;
  if (!baseUrl || !model || !apiKey) throw new Error(prefs.analysisApiMode === "general"
    ? "通用 API 尚未配置，请在主软件「设置 → AI 与模型」添加文字模型，音乐剧本分析会自动继承。"
    : prefs.analysisApiMode === 'catalog' ? '选定的音乐分析来源不可用，请刷新连接状态或重新选择；不会自动切换账号。'
      : "请在音乐分析设置中完整填写自定义 API 地址、密钥和模型，或切回「跟随主程序」。");
  validateBaseUrl(baseUrl);
  const suffix = protocol === "anthropic" ? "/v1/messages" : protocol === "openai-responses" ? "/v1/responses" : "/v1/chat/completions";
  const nativeVendor = prefs.analysisApiMode !== 'custom' && selected && MUSIC_NATIVE_VENDORS.includes(selected.vendorKey) ? selected.vendorKey : undefined;
  return { apiKey, endpoint: endpoint({ key: "music-analysis", baseUrlHint: baseUrl }, suffix), model, protocol,
    ...(nativeVendor ? { nativeVendor, nativeModel: prefs.analysisApiMode === 'catalog' ? prefs.analysisSource?.nativeModel : undefined } : {}),
    selection: { source: prefs.analysisApiMode === 'custom' ? 'custom' : selected?.vendorKey || 'general', model } };
}
export const MUSIC_NATIVE_VENDORS = ['qoder-agent', 'workbuddy-agent', 'codex-agent', 'antigravity-agent'];

import { cliAccess, type ElevenAccess } from './elevenAccess';
import { mutateCatalog, prepareCatalogApiKey, readCatalog, clearModelCatalogVendorApiKey, type CatalogMutation } from './catalogStore';
import { decryptApiKeyRecord, decryptApiKeyRecordAsync, type ApiKeyRecord } from './secrets';
import { findNonHeaderSafeChar } from '../jsonUtils';
import { BUILTIN_MUSIC_MODELS, ELEVEN_STEMS_MODEL, ELEVENLABS_ORIGIN, ELEVENLABS_VENDOR, elevenLabsOperation, elevenLabsModelLabel, record, type ElevenModel } from './elevenLabsSchema';
import type { CatalogState } from './types';

export function upsertElevenModels(tx: CatalogMutation, state: CatalogState, models: ElevenModel[], newModelsEnabled = true) {
  for (const spec of models) {
    const old = state.models.find(m => m.vendorKey === ELEVENLABS_VENDOR && m.modelKey === spec.id);
    const deletedVoiceIds = record(record(old?.meta).elevenLabs).deletedVoiceIds;
    const nextSpec = Array.isArray(deletedVoiceIds) ? { ...spec, deletedVoiceIds, voices: spec.voices?.filter(voice => !deletedVoiceIds.includes(voice.id)) } : spec;
    tx.upsertModel({ vendorKey: ELEVENLABS_VENDOR, modelKey: spec.id, kind: 'audio', enabled: old?.enabled ?? newModelsEnabled,
      labelZh: old?.labelZh || `ElevenLabs · ${elevenLabsModelLabel(spec.id, spec.name, spec.capability)}`,
      meta: { ...record(old?.meta), elevenLabs: nextSpec } });
    const mapping = state.mappings.find(m => m.vendorKey === ELEVENLABS_VENDOR && m.modelKey === spec.id && m.taskKind === 'text_to_audio');
    tx.upsertMapping({ id: mapping?.id || `elevenlabs-${spec.id}-audio`, vendorKey: ELEVENLABS_VENDOR, modelKey: spec.id,
      taskKind: 'text_to_audio', name: spec.name, enabled: mapping?.enabled ?? true, create: elevenLabsOperation(spec) });
  }
}

/** Main process only. Music owns this import; never read catalog credentials back into music settings. */
export async function syncMusicCredentialToCatalog(credential?: ApiKeyRecord, explicit = false, previous?: ApiKeyRecord): Promise<void> {
  // On removal, the previous ciphertext may have just left the music key cache.
  const previousKey = explicit && !credential && previous ? await decryptApiKeyRecordAsync(previous) : '';
  const key = credential?.enabled !== false ? decryptApiKeyRecord(credential) : '';
  if (explicit && credential?.apiKey && !key) throw new Error('无法读取音乐密钥，原模型密钥已保留。');
  let state = readCatalog();
  const shouldImport = () => Boolean(key && (explicit || (!state.apiKeysByVendor[ELEVENLABS_VENDOR]
    && !record(state.vendors.find(v => v.key === ELEVENLABS_VENDOR)?.meta).musicCredentialImported)));
  let prepared: ApiKeyRecord | undefined;
  if (credential && shouldImport()) {
    if (findNonHeaderSafeChar(key)) throw new Error('ElevenLabs API Key 含非法字符，请重新保存。');
    if (credential.enc === 'safeStorage') prepared = { ...credential, vendorKey: ELEVENLABS_VENDOR, enabled: true };
    else {
      prepared = await prepareCatalogApiKey(ELEVENLABS_VENDOR, { apiKey: key, enabled: true });
      // Recheck after the OS round trip so a concurrent disconnect wins.
      state = readCatalog();
    }
  }
  const vendor = state.vendors.find(v => v.key === ELEVENLABS_VENDOR);
  const meta = record(vendor?.meta), saved = state.apiKeysByVendor[ELEVENLABS_VENDOR];
  const importKey = prepared && shouldImport() ? prepared : undefined;
  // Do not revive a deliberately disconnected catalog on every startup.
  const missingModels = BUILTIN_MUSIC_MODELS.filter(id => !state.models.some(m => m.vendorKey === ELEVENLABS_VENDOR && m.modelKey === id));
  const upgradeAdapter = meta.elevenLabsAdapterVersion !== 4;
  if (vendor && !importKey && !missingModels.length && !explicit && !upgradeAdapter) return;
  // Imported music keys must never follow an edited vendor URL or extra headers.
  if (importKey && vendor?.baseUrlHint && new URL(vendor.baseUrlHint).origin !== ELEVENLABS_ORIGIN)
    throw new Error('ElevenLabs 接入地址已被修改。请先在模型接入中恢复官方地址，再同步音乐密钥。');
  mutateCatalog(tx => {
    tx.upsertVendor({ key: ELEVENLABS_VENDOR, name: vendor?.name || 'ElevenLabs', enabled: vendor?.enabled ?? true,
      baseUrlHint: importKey || !vendor ? ELEVENLABS_ORIGIN : vendor.baseUrlHint,
      authType: 'x-api-key', authHeader: 'xi-api-key',
      meta: { ...meta, elevenLabsAdapterVersion: 4, ...(importKey ? { musicCredentialImported: true, extraHeaders: {} } : {}) } });
    if (importKey) tx.upsertApiKey(importKey);
    upsertElevenModels(tx, state, missingModels.map(id => ({ id, name: id, capability: 'music' })));
    if (upgradeAdapter) upsertElevenModels(tx, state, [ELEVEN_STEMS_MODEL]);
    if (upgradeAdapter) upsertElevenModels(tx, state, state.models.filter(m => m.vendorKey === ELEVENLABS_VENDOR).flatMap(m => {
      const spec = record(record(m.meta).elevenLabs);
      return spec.id === m.modelKey && ['music', 'speech', 'conversion', 'stems'].includes(String(spec.capability)) ? [spec as ElevenModel] : [];
    }));
  });
  if (previousKey && previousKey === decryptApiKeyRecord(saved))
    clearModelCatalogVendorApiKey(ELEVENLABS_VENDOR);
}

export function elevenLabsCredential(): ElevenAccess {
  const state = readCatalog(), vendor = state.vendors.find(v => v.key === ELEVENLABS_VENDOR);
  const saved = state.apiKeysByVendor[ELEVENLABS_VENDOR];
  if (!vendor?.enabled || (!vendor.elevenCli && saved?.enabled === false)) throw new Error('请先启用 ElevenLabs 接入。');
  if (new URL(vendor.baseUrlHint || ELEVENLABS_ORIGIN).origin !== ELEVENLABS_ORIGIN)
    throw new Error('ElevenLabs 模型刷新只支持官方接入地址。');
  if (vendor.elevenCli) return cliAccess(state, readCatalog);
  const key = decryptApiKeyRecord(saved);
  if (!key) throw new Error('请先在音乐设置或模型 API 接入中保存 ElevenLabs API Key。');
  return key;
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
vi.mock('electron', async () => ({ app: { getPath: () => process.env.OXLYC_SETTINGS_DIR, getAppPath: () => process.cwd() },
  safeStorage: (await import('../testSupport/testSafeStorage')).testSafeStorage,
}));
import { readCatalog, mutateCatalog, clearModelCatalogVendorApiKey, upsertModelCatalogVendor, upsertModelCatalogVendorApiKey } from './catalogStore';
import { cacheApiKeyRecords, decryptApiKeyRecord } from './secrets';
import { serveMusicPipe } from '../music/musicTransport';
import { readMusicSettings, readMusicCatalogCredential, saveMusicSettings } from '../music/musicSettings';
import { importSavedMusicApi, saveMusicAndSyncCatalog, musicCatalogSettingsView } from '../music/musicCatalogBridge';
import { refreshElevenLabsModels, createElevenLabsVoice } from './elevenLabsRemote';
import { elevenLabsArchetype, musicModelsFromOpenApi } from './elevenLabsSchema';
import { buildProfileHttpRequest } from './profileHttpRequest';
import { syncMusicCredentialToCatalog } from './elevenLabsCatalog';
import { findExecutableModel } from './executableModel';
import { getElevenLabsVoiceLibrary, deleteElevenLabsVoice } from './elevenLabsVoiceManagement';

const schema = { paths: { '/v1/music': { post: { requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Music' } } } } } } }, components: { schemas: { Music: { properties: { model_id: { enum: ['music_v2', 'music_v4'] } } } } } };
let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'eleven-integration-')); vi.stubEnv('OXLYC_SETTINGS_DIR', root); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }); });
const readOnlyFetch = () => vi.fn(async (url: string, init?: RequestInit) => {
  expect(init?.method || 'GET').toBe('GET');
  if (url.endsWith('/openapi.json')) { expect(init?.headers).toEqual({}); return Response.json(schema); }
  expect(init?.headers).toEqual({ 'xi-api-key': 'music-key' });
  if (url.endsWith('/v1/models')) return Response.json([{ model_id: 'eleven_v4', name: 'Next voice', can_do_text_to_speech: true }, { model_id: 'conversion', can_do_voice_conversion: true }]);
  if (url.includes('next_page_token')) return Response.json({ voices: [{ voice_id: 'clone', name: 'My clone', category: 'cloned' }], has_more: false });
  return Response.json({ voices: [{ voice_id: 'stock', name: 'Stock' }], has_more: true, next_page_token: 'second' });
});

describe('ElevenLabs music-to-catalog integration', () => {
  it('does not use a disabled key for an enabled canvas model', async () => {
    await saveMusicAndSyncCatalog({ ...readMusicSettings(), elevenLabsApiKey: 'music-key' });
    await upsertModelCatalogVendorApiKey('elevenlabs', { apiKey: 'disabled-key', enabled: false });
    expect(() => findExecutableModel('elevenlabs', 'music_v2', 'audio')).toThrow('已停用');
  });
  it('imports an existing music key once, encrypts catalog storage and respects later disconnects', async () => {
    await saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: 'music-key' });
    await importSavedMusicApi(); await importSavedMusicApi();
    let state = readCatalog();
    expect(state.models.filter(m => m.vendorKey === 'elevenlabs')).toHaveLength(4);
    expect(decryptApiKeyRecord(state.apiKeysByVendor.elevenlabs)).toBe('music-key');
    expect(fs.readFileSync(path.join(root, 'model-catalog.json'), 'utf8')).not.toContain('music-key');
    expect(JSON.stringify(musicCatalogSettingsView())).not.toContain('music-key');
    clearModelCatalogVendorApiKey('elevenlabs'); await importSavedMusicApi();
    state = readCatalog();
    expect(state.apiKeysByVendor.elevenlabs).toBeUndefined();
    expect(readMusicCatalogCredential()).toBeDefined();
  });
  it('keeps the catalog key if an existing encrypted record cannot be read', async () => {
    await saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: 'existing-encrypted-key' });
    await importSavedMusicApi();
    const saved = readCatalog().apiKeysByVendor.elevenlabs, previous = readMusicCatalogCredential()!;
    expect(saved).toMatchObject({ enc: 'safeStorage', apiKey: previous.apiKey, vendorKey: 'elevenlabs' });
    await Promise.all([cacheApiKeyRecords('music', []), cacheApiKeyRecords('catalog', [])]);
    await expect(syncMusicCredentialToCatalog(previous, true, previous)).rejects.toThrow('原模型密钥已保留');
    expect(readCatalog().apiKeysByVendor.elevenlabs).toEqual(saved);
  });
  it('preserves an independently changed catalog credential when the music key is removed', async () => {
    await saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: 'music-owned' });
    await importSavedMusicApi();
    await upsertModelCatalogVendorApiKey('elevenlabs', { apiKey: 'independent', enabled: true });
    await saveMusicAndSyncCatalog({ ...readMusicSettings(), elevenLabsApiKey: '' });
    expect(readMusicCatalogCredential()).toBeUndefined();
    expect(decryptApiKeyRecord(readCatalog().apiKeysByVendor.elevenlabs)).toBe('independent');
  });
  it('imports a legacy plaintext music key into the catalog only in encrypted form', async () => {
    const legacy = { vendorKey: 'elevenlabs-music', apiKey: 'legacy-credential', enc: 'plain' as const, enabled: true, createdAt: '', updatedAt: '' };
    await syncMusicCredentialToCatalog(legacy);
    const saved = readCatalog().apiKeysByVendor.elevenlabs;
    expect(saved.enc).toBe('safeStorage');
    expect(decryptApiKeyRecord(saved)).toBe(legacy.apiKey);
    expect(fs.readFileSync(path.join(root, 'model-catalog.json'), 'utf8')).not.toContain(legacy.apiKey);
  });
  it('notifies an open workbench on save and clear without sending credentials over its pipe', async () => {
    const messages: unknown[] = [];
    const server = await serveMusicPipe('window', async payload => { messages.push(payload); return {}; });
    try {
      await saveMusicAndSyncCatalog({ ...readMusicSettings(), freesoundApiKey: 'sound-secret' });
      await saveMusicAndSyncCatalog({ ...readMusicSettings(), freesoundApiKey: '' });
      expect(messages).toEqual([{ action: 'refresh-credentials' }, { action: 'refresh-credentials' }]);
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  });
  it('rotates and clears only the music-owned credential; never imports an analysis key', async () => {
    vi.stubGlobal('fetch', readOnlyFetch());
    await saveMusicAndSyncCatalog({ ...readMusicSettings(), elevenLabsApiKey: 'music-key', analysisApiKey: 'analysis-key' });
    expect(decryptApiKeyRecord(readCatalog().apiKeysByVendor.elevenlabs)).toBe('music-key');
    await saveMusicAndSyncCatalog({ ...readMusicSettings(), elevenLabsApiKey: '' });
    expect(readCatalog().apiKeysByVendor.elevenlabs).toBeUndefined();
    expect(readCatalog().apiKeysByVendor['music-analysis']).toBeUndefined();
  });
  it('fetches future versions and paginated cloned voices, preserving disabled entries and default selection', async () => {
    await saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: 'music-key' }); await importSavedMusicApi();
    mutateCatalog(tx => tx.upsertModel({ vendorKey: 'elevenlabs', modelKey: 'music_v2', enabled: false, labelZh: 'My music' }));
    const fetch = readOnlyFetch(); vi.stubGlobal('fetch', fetch);
    const before = readCatalog().defaultTextModel;
    const pending = refreshElevenLabsModels(); expect(refreshElevenLabsModels()).toBe(pending);
    expect(await pending).toMatchObject({ ok: true, voices: 2, unsupported: [] });
    const state = readCatalog();
    expect(state.models.find(m => m.modelKey === 'conversion')?.meta).toMatchObject({ elevenLabs: { capability: 'conversion', voices: expect.arrayContaining([{ id: 'clone', name: 'My clone', category: 'cloned' }]) } });
    expect(state.models.find(m => m.modelKey === 'elevenlabs-stem-separation')).toBeDefined();
    expect(state.defaultTextModel).toEqual(before);
    expect(state.models.find(m => m.modelKey === 'music_v2')).toMatchObject({ enabled: false, labelZh: 'My music' });
    expect(state.models.find(m => m.modelKey === 'music_v1')?.enabled).toBe(true);
    for (const id of ['music_v4', 'eleven_v4', 'conversion']) expect(state.models.find(m => m.modelKey === id)?.enabled).toBe(false);
    const voice = state.models.find(m => m.modelKey === 'eleven_v4')!;
    expect(elevenLabsArchetype(voice.modelKey, voice.meta)?.modes[0].params[0].options).toContainEqual({ value: 'clone', label: 'My clone · 克隆' });
    const model = state.models.find(m => m.modelKey === 'music_v4')!;
    const op = state.mappings.find(m => m.modelKey === model.modelKey)!.create;
    const built = buildProfileHttpRequest({ vendor: state.vendors[0], model, apiKey: 'music-key', operation: op,
      request: { kind: 'text_to_audio', prompt: 'Quiet piano', extras: { ...op.defaultParams, music_length_ms: 20000, force_instrumental: true } } as never });
    expect(built.url).toContain('/v1/music');
    expect(built.headers['xi-api-key']).toBe('music-key');
    expect(built.body).toEqual({ model_id: 'music_v4', prompt: 'Quiet piano', music_length_ms: 20000, force_instrumental: true });
    const speech = buildProfileHttpRequest({ vendor: state.vendors[0], model: voice, apiKey: 'music-key', operation: state.mappings.find(m => m.modelKey === voice.modelKey)!.create,
      request: { kind: 'text_to_audio', prompt: 'Hello', extras: { voice_id: 'clone', stability: 0.5, similarity_boost: 0.75 } } as never });
    expect(speech.url).toContain('/v1/text-to-speech/clone');
    expect(speech.body).toEqual({ model_id: 'eleven_v4', text: 'Hello', voice_settings: { stability: 0.5, similarity_boost: 0.75 } });
    expect(built.query).toEqual({ output_format: 'auto' });
  });
  it('keeps the previous catalog on network failure and rejects credential forwarding to an edited URL', async () => {
    await saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: 'music-key' }); await importSavedMusicApi();
    const before = readCatalog(); vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect((await refreshElevenLabsModels()).ok).toBe(false);
    expect(readCatalog()).toEqual(before);
    upsertModelCatalogVendor({ key: 'elevenlabs', baseUrlHint: 'https://unrelated.example' });
    await expect(syncMusicCredentialToCatalog(readMusicCatalogCredential(), true)).rejects.toThrow('官方地址');
  });
  it('upgrades saved audio mappings on startup without replacing credentials or user choices', async () => {
    await saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: 'music-key' }); await importSavedMusicApi();
    vi.stubGlobal('fetch', readOnlyFetch());
    await refreshElevenLabsModels();
    mutateCatalog(tx => {
      tx.upsertVendor({ key: 'elevenlabs', meta: { musicCredentialImported: true, elevenLabsAdapterVersion: 1 } });
      tx.upsertModel({ vendorKey: 'elevenlabs', modelKey: 'eleven_v4', enabled: false, labelZh: '我的配音模型' });
      const mapping = readCatalog().mappings.find(m => m.modelKey === 'eleven_v4')!;
      tx.upsertMapping({ ...mapping, create: { method: 'POST', path: '/v1/text-to-speech/{{request.params.voice_id}}', body: { text: '{{request.prompt}}' } } });
    });
    const before = readCatalog();
    await importSavedMusicApi();
    const after = readCatalog();
    expect(after.apiKeysByVendor).toEqual(before.apiKeysByVendor);
    expect(after.defaultTextModel).toEqual(before.defaultTextModel);
    expect(after.mappings.find(m => m.modelKey === 'music_v2_5')?.create?.body).toMatchObject({
      reference_video_urls: '{{request.params.reference_video_urls}}',
      reference_audio_urls: '{{request.params.reference_audio_urls}}',
    });
    expect(after.models.find(m => m.modelKey === 'eleven_v4')).toMatchObject({ enabled: false, labelZh: '我的配音模型' });
    expect(after.mappings.find(m => m.modelKey === 'eleven_v4')?.create).toMatchObject({
      query: { output_format: '{{request.params.output_format}}' },
      body: { voice_settings: { stability: '{{request.params.stability}}', similarity_boost: '{{request.params.similarity_boost}}' } },
    });
    await importSavedMusicApi();
    expect(readCatalog()).toEqual(after);
  });
  it('creates a clone once and reports verification even if follow-up refresh fails', async () => {
    await saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: 'music-key' }); await importSavedMusicApi();
    const posts: RequestInit[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (init.method !== 'POST') throw new Error('offline');
      expect(url).toBe('https://api.elevenlabs.io/v1/voices/add'); posts.push(init);
      const form = init.body as FormData;
      expect(form.get('name')).toBe('My voice'); expect(form.getAll('files')).toHaveLength(1);
      expect(form.get('remove_background_noise')).toBe('true');
      expect(init.headers).toEqual({ 'xi-api-key': 'music-key' });
      return Response.json({ voice_id: 'new-clone', requires_verification: true });
    }));
    expect(await createElevenLabsVoice({ name: 'My voice', removeBackgroundNoise: true, samples: [{ name: 'sample.wav', type: 'audio/wav', bytes: new Uint8Array([1, 2]).buffer }] }))
      .toMatchObject({ voiceId: 'new-clone', requiresVerification: true, message: expect.stringContaining('已创建') });
    expect(posts).toHaveLength(1);
    await expect(createElevenLabsVoice({ name: 'Invalid', samples: [] })).rejects.toThrow('请选择');
    expect(posts).toHaveLength(1);
  });
  it('reads music model enums only from the official music request schema', () => {
    expect(musicModelsFromOpenApi(schema)).toEqual(['music_v2', 'music_v4']);
    expect(musicModelsFromOpenApi({ arbitrary: ['music_v99'] })).toEqual([]);
  });
  it('stops before uploading any sample when the account has no voice slots', async () => {
    await saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: 'music-key' }); await importSavedMusicApi();
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      expect(init.method).not.toBe('POST');
      expect(url).toBe('https://api.elevenlabs.io/v1/user/subscription');
      return Response.json({ voice_slots_used: 10, voice_limit: 10, can_use_instant_voice_cloning: true });
    });
    vi.stubGlobal('fetch', fetch);
    await expect(createElevenLabsVoice({ name: 'My voice', samples: [{ name: 'sample.wav', type: 'audio/wav', bytes: new Uint8Array([1, 2]).buffer }] })).rejects.toThrow('名额已满（10 / 10）');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('reports voices_write on clone failure without retry, refresh or modifying saved credentials', async () => {
    await saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: 'music-key' }); await importSavedMusicApi();
    const before = readCatalog().apiKeysByVendor;
    const fetch = vi.fn(async (url: string) => url.endsWith('/subscription') ? Response.json({voice_limit: 10, voice_slots_used: 1})
      : Response.json({detail:{status:'unauthorized',message:'The API key you used is missing the permission voices_write to execute this operation.'}},{status:401}));
    vi.stubGlobal('fetch',fetch);
    await expect(createElevenLabsVoice({name:'My voice',samples:[{name:'sample.wav',type:'audio/wav',bytes:new Uint8Array([1,2]).buffer}]})).rejects.toThrow('voices_write');
    expect(fetch.mock.calls.map(([url])=>new URL(url).pathname)).toEqual(['/v1/user/subscription','/v1/voices/add']);
    expect(readCatalog().apiKeysByVendor).toEqual(before);
  });
  it('allows restricted subscription reads and exposes the POST error without retrying', async () => {
    await saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: 'music-key' }); await importSavedMusicApi();
    const fetch = vi.fn(async (_url: string, init: RequestInit) => init.method !== 'POST'
      ? Response.json({ detail: { code: 'insufficient_permissions' } }, { status: 403 })
      : Response.json({ detail: { status: 'invalid_audio', message: 'Cannot decode sample.wav' } }, { status: 400 }));
    vi.stubGlobal('fetch', fetch);
    const request = createElevenLabsVoice({ name: 'My voice', samples: [{ name: 'sample.wav', type: 'audio/wav', bytes: new Uint8Array([1, 2]).buffer }] });
    await expect(request).rejects.toThrow('invalid_audio');
    await expect(request).rejects.not.toThrow('sample.wav');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('lists previews and authoritative slots without exposing subscription billing fields', async () => {
    await saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: 'music-key' }); await importSavedMusicApi();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/subscription')
      ? Response.json({ voice_slots_used: 10, voice_limit: 10, open_invoices: [{ private: true }] })
      : Response.json({ voices: [{ voice_id: 'clone', name: 'Clone', category: 'cloned', preview_url: 'https://storage.googleapis.com/voice.mp3' }, { voice_id: 'bad', name: 'Bad', category: 'cloned', preview_url: 'javascript:alert(1)' }], has_more: false })));
    const result = await getElevenLabsVoiceLibrary();
    expect(result).toMatchObject({ slotsUsed: 10, voiceLimit: 10, voices: [{ previewUrl: 'https://storage.googleapis.com/voice.mp3' }, { id: 'bad' }] });
    expect(result.voices[1].previewUrl).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain('open_invoices');
  });
  it('requires explicit confirmation and rejects renamed or preset voices before DELETE', async () => {
    await saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: 'music-key' }); await importSavedMusicApi();
    const fetch = vi.fn(async () => Response.json({ voice_id: 'clone', name: 'Changed', category: 'premade' })); vi.stubGlobal('fetch', fetch);
    await expect(deleteElevenLabsVoice({ voiceId: 'clone', name: 'Clone' } as never)).rejects.toThrow('确认删除');
    expect(fetch).not.toHaveBeenCalled();
    await expect(deleteElevenLabsVoice({ voiceId: 'clone', name: 'Clone', confirmed: true })).rejects.toThrow('信息已变化');
    await expect(deleteElevenLabsVoice({ voiceId: 'clone', name: 'Changed', confirmed: true })).rejects.toThrow('不支持');
    expect(fetch.mock.calls).toHaveLength(2);
  });
  it('removes a voice once, prevents stale refresh resurrection, and blocks old generation selections', async () => {
    await saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: 'music-key' }); await importSavedMusicApi();
    vi.stubGlobal('fetch', readOnlyFetch()); await refreshElevenLabsModels();
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve });
    const remoteRead = readOnlyFetch();
    const requests: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      requests.push(`${init.method || 'GET'} ${url}`);
      if (url.endsWith('/v1/voices/clone')) return init.method === 'DELETE' ? Response.json({ status: 'ok' }) : Response.json({ voice_id: 'clone', name: 'My clone', category: 'cloned' });
      if (url.includes('/v2/voices?')) await pending;
      return remoteRead(url, init);
    }));
    const refresh = refreshElevenLabsModels();
    const deleted = await deleteElevenLabsVoice({ voiceId: 'clone', name: 'My clone', confirmed: true });
    release(); await refresh;
    expect(deleted.message).toContain('已有配音文件保留');
    expect(requests.filter(request => request.startsWith('DELETE '))).toHaveLength(1);
    const state = readCatalog(), voice = state.models.find(model => model.modelKey === 'eleven_v4')!;
    const meta = voice.meta as Record<string, unknown>;
    expect(JSON.stringify(meta.elevenLabs)).not.toContain('My clone');
    expect(elevenLabsArchetype(voice.modelKey, { ...meta, elevenLabsClone: { voiceId: 'clone', name: 'My clone', requiresVerification: false } })?.modes[0].params[0].options).not.toContainEqual({ value: 'clone', label: 'My clone · 克隆' });
    expect(() => buildProfileHttpRequest({ vendor: state.vendors.find(v => v.key === 'elevenlabs')!, model: voice, apiKey: 'music-key', operation: state.mappings.find(m => m.modelKey === 'eleven_v4')!.create,
      request: { kind: 'text_to_audio', prompt: 'hello', extras: { voice_id: 'clone' } } as never })).toThrow('音色已删除');
  });
  it('preserves the catalog on DELETE rejection and never automatically retries', async () => {
    await saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: 'music-key' }); await importSavedMusicApi();
    const before = readCatalog();
    const fetch = vi.fn(async (_url: string, init: RequestInit) => init.method === 'DELETE' ? Response.json({ detail: { code: 'insufficient_permissions' } }, { status: 403 }) : Response.json({ voice_id: 'clone', name: 'Clone', category: 'cloned' }));
    vi.stubGlobal('fetch', fetch);
    await expect(deleteElevenLabsVoice({ voiceId: 'clone', name: 'Clone', confirmed: true })).rejects.toThrow('insufficient_permissions');
    expect(readCatalog()).toEqual(before);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

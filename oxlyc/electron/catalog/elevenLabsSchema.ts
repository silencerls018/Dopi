import { sourceText } from '../i18n/uiText'
// Official contracts: /v1/models, /v2/voices and /v1/music (OpenAPI).
// Pure, serializable metadata shared by the catalog and canvas; no credentials.
export const ELEVENLABS_VENDOR = 'elevenlabs';
export const ELEVENLABS_ORIGIN = 'https://api.elevenlabs.io';
export const BUILTIN_MUSIC_MODELS = ['music_v2_5', 'music_v2', 'music_v1'];
export type ElevenVoice = { id: string; name: string; category: string; previewUrl?: string };
export type ElevenLabsVoiceLibrary = { voices: ElevenVoice[]; slotsUsed: number | null; voiceLimit: number | null; warning?: string };
export type ElevenLabsDeleteVoiceRequest = { voiceId: string; name: string; confirmed: true };
export type ElevenCapability = 'music' | 'speech' | 'conversion' | 'stems';
export type ElevenModel = { id: string; name: string; capability: ElevenCapability; voices?: ElevenVoice[]; canConvert?: boolean; deletedVoiceIds?: string[] };
export const ELEVEN_STEMS_MODEL: ElevenModel = { id: 'elevenlabs-stem-separation', name: '音乐分轨', capability: 'stems' };
export type ElevenLabsRefreshResult = { ok: boolean; updated: number; voices: number; unsupported: string[]; message: string };
export type ElevenLabsCloneRequest = { name: string; removeBackgroundNoise?: boolean; samples: { name: string; type: string; bytes: ArrayBuffer }[] };
export type ElevenLabsCloneResult = { voiceId: string; requiresVerification: boolean; message: string };
type Parameter = { key: string; label: string; type: 'select' | 'text' | 'number'; options: { value: string | number | boolean; label: string }[]; defaultValue: string | number | boolean; min?: number; max?: number; step?: number };
export const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';

export function elevenLabsPurpose(meta: unknown): ElevenCapability | null {
  const capability = record(record(meta).elevenLabs).capability;
  return capability === 'music' || capability === 'speech' || capability === 'conversion' || capability === 'stems' ? capability : null;
}

export function elevenLabsModelLabel(id: string, name: string, capability: string): string {
  const purpose = capability === 'music' ? '配乐' : capability === 'conversion' ? '声音转换' : capability === 'stems' ? '分轨工具' : '配音';
  const detail = id === 'eleven_v4' ? ' · 质量优先' : id === 'eleven_v4_turbo' ? ' · 低延迟' : '';
  return `${purpose} · ${name || id}${detail}`;
}

export function parseElevenModels(value: unknown): { supported: ElevenModel[]; unsupported: string[] } {
  if (!Array.isArray(value)) throw new Error('ElevenLabs 返回的不是模型列表。');
  const supported: ElevenModel[] = [], unsupported: string[] = [];
  for (const raw of value) {
    const row = record(raw), id = text(row.model_id);
    if (!id) continue;
    if (row.can_do_text_to_speech === true) supported.push({ id, name: text(row.name) || id, capability: 'speech', ...(row.can_do_voice_conversion === true ? { canConvert: true } : {}) });
    else if (row.can_do_voice_conversion === true) supported.push({ id, name: text(row.name) || id, capability: 'conversion' });
    else unsupported.push(text(row.name) || id);
  }
  return { supported: [...new Map(supported.map(row => [row.id, row])).values()], unsupported };
}

export function parseElevenVoices(value: unknown): ElevenVoice[] {
  const rows = record(value).voices;
  if (!Array.isArray(rows)) throw new Error('ElevenLabs 返回的不是音色列表。');
  return rows.flatMap(raw => {
    const row = record(raw), id = text(row.voice_id);
    let previewUrl = '';
    try { const url = new URL(text(row.preview_url)); if (url.protocol === 'https:' && !url.username && !url.password) previewUrl = url.href; } catch { /* No playable preview. */ }
    return id && /^[\w-]+$/.test(id) ? [{ id, name: text(row.name) || id, category: text(row.category), ...(previewUrl ? { previewUrl } : {}) }] : [];
  });
}

/** Resolve only local schema references, never execute or follow remote schema URLs. */
export function musicModelsFromOpenApi(raw: unknown): string[] {
  const doc = record(raw);
  const resolve = (value: unknown, depth = 0): Record<string, unknown> => {
    const obj = record(value), ref = text(obj.$ref);
    if (!ref || depth > 8 || !ref.startsWith('#/')) return obj;
    return resolve(ref.slice(2).split('/').reduce<unknown>((v, key) => record(v)[key.replace(/~1/g, '/').replace(/~0/g, '~')], doc), depth + 1);
  };
  const post = record(record(record(doc.paths)['/v1/music']).post);
  const body = resolve(post.requestBody);
  const schema = resolve(record(record(body.content)['application/json']).schema);
  const model = resolve(record(schema.properties).model_id);
  const variants = [model, ...(Array.isArray(model.anyOf) ? model.anyOf.map(v => resolve(v)) : [])];
  return [...new Set(variants.flatMap(v => Array.isArray(v.enum) ? v.enum : []))]
    .filter((v): v is string => typeof v === 'string' && /^music_[\w.-]+$/.test(v));
}

export function elevenLabsArchetype(modelKey: string, meta: unknown) {
  const spec = record(record(meta).elevenLabs), capability = spec.capability;
  if (capability !== 'music' && capability !== 'speech' && capability !== 'conversion' && capability !== 'stems') return null;
  const voices = Array.isArray(spec.voices) ? [...spec.voices] as ElevenVoice[] : [];
  // Live manager results may arrive before the cached model list includes the selected voice.
  const selected = record(record(meta).elevenLabsSelectedVoice);
  if (typeof selected.id === 'string' && selected.id && selected.id === record(meta).voice_id &&
    !(Array.isArray(spec.deletedVoiceIds) && spec.deletedVoiceIds.includes(selected.id)) && !voices.some(v => v.id === selected.id))
    voices.push({ id: selected.id, name: text(selected.name) || selected.id, category: text(selected.category) });
  const clone = record(record(meta).elevenLabsClone);
  if (typeof clone.voiceId === 'string' && clone.requiresVerification === false && !(Array.isArray(spec.deletedVoiceIds) && spec.deletedVoiceIds.includes(clone.voiceId)) && !voices.some(v => v.id === clone.voiceId))
    voices.push({ id: clone.voiceId, name: text(clone.name) || clone.voiceId, category: 'cloned' });
  const params: Parameter[] = capability === 'music' ? [
    { key: 'music_length_ms', label: sourceText('duration'), type: 'select', options: [3, 5, 10, 20, 30, 60, 120, 180, 300, 600].map(n => ({ value: n * 1000, label: sourceText('seconds', { value1: n }) })), defaultValue: 30000 },
    { key: 'force_instrumental', label: sourceText('vocals'), type: 'select', options: [{ value: true, label: sourceText('instrumental') }, { value: false, label: sourceText('allowVocals') }], defaultValue: true },
  ] : capability === 'stems' ? [
    { key: 'stem_variation_id', label: sourceText('stemSeparation'), type: 'select', options: [{ value: 'two_stems_v1', label: sourceText('2StemsVocalsAccompaniment') }, { value: 'six_stems_v1', label: sourceText('6StemsSeparateInstruments') }], defaultValue: 'six_stems_v1' },
  ] : [
    { key: 'voice_id', label: sourceText('voice'), type: voices.length ? 'select' : 'text', options: voices.map(v => ({ value: v.id, label: `${v.name}${['cloned', 'professional'].includes(v.category) ? ' · 克隆' : ''}` })), defaultValue: voices[0]?.id || '' },
  ];
  if (capability === 'speech' && ['eleven_v4', 'eleven_v4_turbo'].includes(modelKey)) params.push(
    { key: 'stability', label: sourceText('stability'), type: 'number', options: [], min: 0, max: 1, step: 0.05, defaultValue: 0.5 },
    { key: 'similarity_boost', label: sourceText('voiceSimilarity'), type: 'number', options: [], min: 0, max: 1, step: 0.05, defaultValue: 0.75 },
  );
  params.push({ key: 'output_format', label: sourceText('outputFormat'), type: 'select', options: capability === 'music'
    ? [{ value: 'auto', label: sourceText('mp3ModelRecommendedQuality') }, { value: 'mp3_44100_128', label: 'MP3 · 44.1 kHz / 128 kbps' }, { value: 'mp3_48000_192', label: 'MP3 · 48 kHz / 192 kbps' }]
    : [{ value: 'mp3_44100_128', label: 'MP3 · 128 kbps' }, { value: 'mp3_44100_192', label: sourceText('mp3192KbpsRequiresASupportedPlan') }, { value: 'wav_44100', label: sourceText('wav441KhzRequiresASupportedPlan') }],
    defaultValue: capability === 'music' ? 'auto' : 'mp3_44100_128' });
  if (capability === 'stems') params.find(p => p.key === 'output_format')!.options = params.find(p => p.key === 'output_format')!.options.filter(o => o.value !== 'wav_44100');
  const slots: { kind:'audio_ref'|'video_ref'; label:string; min:number; max:number; numbered?:boolean }[] =
    [{ kind:'audio_ref', label:sourceText('inputAudio'), min:1, max:1 }];
  const modes = [{ id: capability as string, intent: 'text' as 'text' | 'single' | 'edit', vendorTerm: capability === 'music' ? '文字配乐' : capability === 'conversion' ? '声音转换' : capability === 'stems' ? '音乐分轨' : '配音生成',
    hint: capability === 'music' ? sourceText('describeTheMusicalStyleMoodAndInstruments') : capability === 'speech' ? sourceText('enterDialogueAndChooseAVoice') : sourceText('connectOrUploadAudio'),
    promptRequired: capability === 'music' || capability === 'speech', modelEnum: modelKey,
    slots: capability === 'conversion' || capability === 'stems' ? slots : [], params }];
  if (capability === 'conversion' || spec.canConvert === true) {
    const conversion = { id: 'conversion', intent: 'single' as const, vendorTerm: '声音转换', hint: sourceText('preserveThePerformanceAndConvertToTheTarget'), promptRequired: false, modelEnum: modelKey, slots,
      params: [...params, { key: 'remove_background_noise', label: sourceText('removeBackgroundNoise'), type: 'select' as const, options: [{ value: false, label: sourceText('close') }, { value: true, label: sourceText('on') }], defaultValue: false }] };
    if (capability === 'conversion') modes[0] = conversion; else modes.push(conversion);
  }
  if (capability === 'music' && ['music_v2', 'music_v2_5'].includes(modelKey)) {
    const planParams = params.filter(p => p.key !== 'force_instrumental');
    const strength: Parameter = { key: 'condition_strength', label: sourceText('referenceStrength'), type: 'select', options: [{ value: 'low', label: sourceText('low') }, { value: 'medium', label: sourceText('medium') }, { value: 'high', label: sourceText('high') }, { value: 'xhigh', label: sourceText('veryHigh') }], defaultValue: 'medium' };
    modes.push({ id: 'reference_music', intent: 'single', vendorTerm: '参考 demo', hint: sourceText('chooseAReferenceClipUpTo30Seconds'), promptRequired: true, modelEnum: modelKey, slots, params: [...planParams, strength] });
    modes.push({ id: 'inpaint', intent: 'edit', vendorTerm: '局部重绘', hint: sourceText('replaceTheSelectedSectionAndRetainTheRest'), promptRequired: true, modelEnum: modelKey, slots, params: planParams.filter(p => p.key !== 'music_length_ms') });
  }
  if (capability === 'music' && BUILTIN_MUSIC_MODELS.includes(modelKey)) {
    const output = params.filter(p => p.key === 'output_format');
    modes.push(
      { id: 'arrange_music', intent: 'text', vendorTerm: '分段编曲', hint: sourceText('musicPlanHint'), promptRequired: false, modelEnum: modelKey, slots: [], params: output },
      { id: 'video_music', intent: 'single', vendorTerm: '视频配乐', hint: sourceText('musicVideoHint'), promptRequired: false, modelEnum: modelKey,
        slots: [{ kind: 'video_ref', label: sourceText('musicVideoSource'), min: 1, max: 10, numbered:true }], params: [] },
      { id: 'extract_music', intent: 'edit', vendorTerm: '提取编曲', hint: sourceText('musicExtractHint'), promptRequired: false, modelEnum: modelKey, slots, params: [] },
    );
  }
  return {
    id: `elevenlabs-${modelKey}`, family: `elevenlabs-${capability}`, label: elevenLabsModelLabel(modelKey, text(spec.name), capability),
    kind: 'audio' as const, defaultModeId: capability, transportTaskKind: 'text_to_audio' as const, identifierPatterns: [modelKey],
    modes,
  };
}

export function elevenLabsOperation(model: ElevenModel) {
  // The native audioResponse handler constructs multipart / composition plans.
  // This template also declares the consumed reference fields for the canvas reachability guard.
  const music = model.capability === 'music';
  const v4 = !music && ['eleven_v4', 'eleven_v4_turbo'].includes(model.id);
  return {
    audioResponse: 'elevenlabs' as const,
    method: 'POST', path: music ? '/v1/music' : model.capability === 'stems' ? '/v1/music/stem-separation' : model.capability === 'conversion' ? '/v1/speech-to-speech/{{request.params.voice_id}}' : '/v1/text-to-speech/{{request.params.voice_id}}',
    query: { output_format: '{{request.params.output_format}}' }, headers: { 'Content-Type': 'application/json' },
    body: music
      ? { model_id: model.id, prompt: '{{request.prompt}}', music_length_ms: '{{request.params.music_length_ms}}', force_instrumental: '{{request.params.force_instrumental}}', reference_video_urls: '{{request.params.reference_video_urls}}', reference_audio_urls: '{{request.params.reference_audio_urls}}' }
      : { model_id: model.id, text: '{{request.prompt}}', reference_audio_urls: '{{request.params.reference_audio_urls}}', ...(v4 ? { voice_settings: { stability: '{{request.params.stability}}', similarity_boost: '{{request.params.similarity_boost}}' } } : {}) },
    defaultParams: music ? { music_length_ms: 30000, force_instrumental: true, response_format: 'mp3', output_format: 'auto' }
      : { voice_id: model.voices?.[0]?.id || '', response_format: 'mp3', output_format: 'mp3_44100_128', ...(v4 ? { stability: 0.5, similarity_boost: 0.75 } : {}) },
  };
}

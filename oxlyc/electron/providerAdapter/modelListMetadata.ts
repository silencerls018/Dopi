import { sourceText } from '../i18n/uiText'
import type { AdapterModelDraft } from './types';
import type { HttpOperation } from '../catalog/types';

export type ModelListMetadata = { id: string; category?: string; capability_tags?: string[]; parameters?: Record<string, unknown>; reasoningEfforts?: string[] };
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const LABELS: Record<string, string> = { size: '比例 / 尺寸', aspect_ratio: '比例', resolution: '分辨率', n: '生成数量', quality: '画质', duration: '时长', version: '模型版本', speed: '生成速度' };

export function parseModelListMetadata(text: string): ModelListMetadata[] {
  try {
    const json = JSON.parse(text);
    const list = Array.isArray(json) ? json : record(json).data;
    if (!Array.isArray(list)) return [];
    return list.flatMap(value => {
      const item = record(value);
      if (typeof item.id !== 'string') return [];
      const levels = record(item.effort).supported_levels;
      return [{ id: item.id.trim(), ...(typeof item.category === 'string' ? { category: item.category } : {}),
        ...(Array.isArray(levels) ? { reasoningEfforts: [...new Set(levels.filter((value): value is string => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(value)))] } : {}),
        ...(Array.isArray(item.capability_tags) ? { capability_tags: item.capability_tags.filter((tag): tag is string => typeof tag === 'string') } : {}),
        ...(item.parameters && typeof item.parameters === 'object' ? { parameters: record(item.parameters) } : {}) }];
    });
  } catch { return []; }
}

export function modelSchemaControls(metadata: ModelListMetadata): NonNullable<AdapterModelDraft['parameters']> {
  const schema = record(metadata.parameters?.input_schema);
  const properties = record(schema.properties);
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  return Object.entries(properties).flatMap(([key, value]) => {
    if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key) || ['model', 'prompt', 'stream', 'user', 'callback_url', 'webhook_url', 'webhook', 'mask_url', 'image_url', 'video_url', 'api_key'].includes(key)) return [];
    const field = record(value);
    if (field.const !== undefined || !['string', 'integer', 'number', 'boolean'].includes(String(field.type))) return [];
    const examples = !Array.isArray(field.enum) && Array.isArray(field.examples) ? field.examples.filter(v => typeof v === 'string') : [];
    const values = Array.isArray(field.enum) ? field.enum.filter(v => typeof v === 'string') : examples;
    const type = values.length ? 'select' as const : field.type === 'integer' || field.type === 'number' ? 'number' as const : field.type === 'boolean' ? 'boolean' as const : 'text' as const;
    return [{ key, label: LABELS[key] || String(field.title || key), type,
      ...(field.default === undefined && !required.has(key) ? { optional: true, placeholder: sourceText('providerDefault') } : {}),
      ...(field.default === undefined && required.has(key) ? { placeholder: sourceText('required') } : {}),
      ...(typeof field.description === 'string' ? { description: field.description } : {}),
      ...(typeof field['x-placeholder'] === 'string' ? { placeholder: field['x-placeholder'] } : {}),
      ...(examples.length ? { allowCustom: true } : {}),
      ...(field['x-random-mode'] === 'omit' ? { randomMode: 'omit' as const } : {}),
      ...(field.type === 'integer' ? { step: 1 } : typeof field.multipleOf === 'number' && field.multipleOf > 0 ? { step: field.multipleOf } : {}),
      ...(values.length ? { options: values.map(value => ({ value, label: value })) } : {}),
      ...(['string', 'number', 'boolean'].includes(typeof field.default) ? { default: field.default as string | number | boolean } : {}),
      ...(typeof field.minimum === 'number' ? { min: field.minimum } : {}),
      ...(typeof field.maximum === 'number' ? { max: field.maximum } : {}),
    }];
  });
}

/** Bind documented flat JSON fields only when the compiled endpoint matches the schema. */
export function withModelSchema(model: AdapterModelDraft, metadata: ModelListMetadata | undefined): AdapterModelDraft {
  if (!metadata || metadata.id !== model.modelKey) return model;
  const controls = modelSchemaControls(metadata);
  if (!controls.length) return model;
  const endpoint = String(metadata.parameters?.endpoint || '').replace(/^\/v1\//, '/');
  const compatible = (create: HttpOperation) => create.method === metadata.parameters?.method &&
    create.path.replace(/^\/v1\//, '/') === endpoint && !!create.body && typeof create.body === 'object' && !Array.isArray(create.body);
  if (!model.modes.every(mode => compatible(mode.create))) return model;
  const old = model.parameters || [];
  const boundControls = controls.map(control => {
    const body = record(model.modes[0]?.create.body);
    const match = typeof body[control.key] === 'string' ? /^\{\{request\.params\.([a-zA-Z][a-zA-Z0-9_]*)\}\}$/.exec(body[control.key] as string) : null;
    return { ...control, key: match?.[1] || control.key };
  });
  return { ...model, parameters: [...boundControls, ...old.filter(item => !boundControls.some(control => control.key === item.key))],
    modes: model.modes.map(mode => ({ ...mode, create: { ...mode.create,
      defaultParams: { ...Object.fromEntries(boundControls.filter(control => control.default !== undefined).map(control => [control.key, control.default])), ...mode.create.defaultParams }, body: {
      ...record(mode.create.body), ...Object.fromEntries(controls.map((control, index) => [control.key, `{{request.params.${boundControls[index].key}}}`])),
    } } })),
  };
}

const cache = new Map<string, { at: number; models: ModelListMetadata[] }>();
export function cacheModelMetadata(baseUrl: string, models: ModelListMetadata[], append = false): void {
  if (cache.size > 20) cache.clear();
  const previous = append ? cachedModelMetadata(baseUrl) : [];
  cache.set(baseUrl, { at: Date.now(), models: [...new Map([...previous, ...models].map(model => [model.id, model])).values()] });
}
export function cachedModelMetadata(baseUrl: string): ModelListMetadata[] {
  const entry = cache.get(baseUrl);
  return entry && Date.now() - entry.at < 15 * 60_000 ? entry.models : [];
}

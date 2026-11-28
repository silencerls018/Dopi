import { describe, expect, it } from 'vitest';
import { apimartAdapter } from './apimartAdapter';
import { asyncImageAdapter } from './asyncMediaAdapter';
import { buildProfileHttpRequest } from '../catalog/profileHttpRequest';
import { buildProfileTaskResult } from '../runtime';
import { extractTaskId } from '../ai/requestPipeline';
import { migrateDocumentedAdapters, migrateDocumentedParameterControls } from '../catalog/documentedAdapterMigration';
import type { CatalogState, Model, Vendor } from '../catalog/types';
import { toCatalogModelOptions } from '../../src/config/modelOptionMappers';
import { resolveRenderedControls } from '../../src/workbench/generationCanvas/nodes/nodeModelArchetype';
import { protocolParameterValues } from '../catalog/protocolParameterValues';
import { imageEditGuardError } from '../catalog/taskParams';

const vendor: Vendor = { key: 'custom-apimart-name', name: 'Test', enabled: true, authType: 'bearer', baseUrlHint: 'https://api.apimart.ai/v1', createdAt: '', updatedAt: '' };
const model = (key: string): Model => ({ vendorKey: vendor.key, modelKey: key, labelZh: key, kind: 'image', enabled: true, createdAt: '', updatedAt: '' });

describe('documented async adapters', () => {
  it('publishes fixed batch count, ratio choices, zero-based sliders and explicitly supported seed mode', () => {
    const mj = model('midjourney');
    const candidate = apimartAdapter(vendor, [mj])!.models[0];
    const [option] = toCatalogModelOptions([{ ...mj, meta: { parameters: candidate.parameters, fixedOutputCount: candidate.fixedOutputCount, adapter: { configuredRevision: 'test' } } }]);
    const controls = resolveRenderedControls(option, {}, true, false);
    expect(option.meta).toMatchObject({ fixedOutputCount: 4 });
    expect(controls.find(control => control.key === 'size')).toMatchObject({ type: 'select', allowCustom: true, options: expect.arrayContaining([{ value: '16:9', label: '16:9' }]) });
    expect(controls.find(control => control.key === 'stylize')).toMatchObject({ type: 'number', min: 0, max: 1000, optional: true });
    expect(controls.find(control => control.key === 'iw')).toMatchObject({ min: 0, max: 3, step: 0.1 });
    expect(controls.find(control => control.key === 'seed')).toMatchObject({ randomMode: 'omit', min: 0, max: 4294967295 });
    expect(candidate.modes[0].create.body).not.toHaveProperty('n');
    const random = buildProfileHttpRequest({ vendor, model: { ...mj, meta: { parameters: candidate.parameters } }, apiKey: 'fixture', operation: candidate.modes[0].create,
      request: { kind: 'text_to_image', prompt: 'fixture', extras: { seed: null } } });
    expect(random.body).not.toHaveProperty('seed');
  });

  it('refreshes managed v9 MJ controls offline and leaves routes and custom models untouched', () => {
    const original: CatalogState = { version: 9, vendors: [vendor], models: [model('midjourney')], mappings: [], apiKeysByVendor: {} };
    const configured = migrateDocumentedAdapters(original, 'first');
    const meta = configured.models[0].meta as Record<string, unknown>;
    delete meta.fixedOutputCount;
    meta.parameters = (meta.parameters as Array<Record<string, unknown>>).map(control => {
      const { description: _description, allowCustom: _custom, randomMode: _random, ...old } = control;
      return control.key === 'size' ? { key: 'size', label: '比例 / 尺寸', type: 'text', default: '1:1' } : old;
    });
    const refreshed = migrateDocumentedParameterControls(configured, 'second');
    expect(refreshed.models[0].meta).toMatchObject({ fixedOutputCount: 4, parameters: expect.arrayContaining([expect.objectContaining({ key: 'seed', randomMode: 'omit' })]) });
    expect(refreshed.mappings).toEqual(configured.mappings);
    expect(migrateDocumentedParameterControls(refreshed, 'third')).toEqual(refreshed);
    const custom = structuredClone(configured);
    (custom.models[0].meta!.parameters as unknown[]).push({ key: 'custom', type: 'text' });
    expect(migrateDocumentedParameterControls(custom)).toEqual(custom);
    const customRoute = structuredClone(configured);
    customRoute.mappings[0].create.path = '/custom';
    expect(migrateDocumentedParameterControls(customRoute)).toEqual(customRoute);
  });
  it.each(['midjourney', 'gpt-image-2.5-ext'])('%s sends canvas reference images through the declared edit route', key => {
    const selected = model(key);
    const edit = apimartAdapter(vendor, [selected])!.models[0].modes.find(mode => mode.taskKind === 'image_edit')!;
    const request = { kind: 'image_edit' as const, prompt: 'fixture', extras: { referenceImages: ['https://cdn.example.com/ref.png'] } };
    expect(imageEditGuardError(request.kind, request, true, key, edit.create.body)).toBeNull();
    const built = buildProfileHttpRequest({ vendor, model: selected, apiKey: 'fixture', operation: edit.create, request });
    expect(built.body).toMatchObject({ image_urls: request.extras.referenceImages });
  });
  it('omits cleared optional values while retaining meaningful zero and false values', () => {
    const mj = model('midjourney');
    mj.meta = { parameters: apimartAdapter(vendor, [mj])!.models[0].parameters };
    const params = protocolParameterValues(mj, { version: '', style: null, seed: 0, tile: false, chaos: '', size: '16:9' });
    expect(params).toEqual({ seed: 0, tile: false, size: '16:9' });
  });
  it('uses MJ-specific settings in the actual request and accepts both task receipt formats', async () => {
    const mj = model('midjourney');
    const candidate = apimartAdapter(vendor, [mj])!.models[0];
    const [option] = toCatalogModelOptions([{ ...mj, meta: { parameters: candidate.parameters, adapter: { configuredRevision: 'test' } } }]);
    expect(resolveRenderedControls(option, {}, true, false).map(control => control.key)).toEqual(expect.arrayContaining(['style', 'stylize', 'chaos', 'seed', 'negative_prompt', 'iw']));
    const mode = candidate.modes[0];
    const request = { kind: 'text_to_image' as const, prompt: 'fixture', width: 1024, height: 1024, extras: { size: '16:9', version: '6.1', speed: 'fast', stylize: 750, chaos: 10, tile: true, seed: 0, negative_prompt: 'blur', idempotencyKey: 'same-user-operation' } };
    const built = buildProfileHttpRequest({ vendor, model: mj, apiKey: 'fixture-only', request, operation: mode.create });
    expect(built.url).toBe('https://api.apimart.ai/v1/midjourney/generations');
    expect(built.body).toMatchObject({ prompt: 'fixture', size: '16:9', version: '6.1', speed: 'fast', stylize: 750, chaos: 10, tile: true, seed: 0, negative_prompt: 'blur' });
    expect(built.body).not.toHaveProperty('resolution');
    expect(built.headers['Idempotency-Key']).toBe('same-user-operation');
    const mapping = { ...mode, id: 'test', vendorKey: vendor.key, name: '', enabled: true, createdAt: '', updatedAt: '' };
    for (const response of [{ data: [{ task_id: 'task_real' }] }, { data: { id: 'task_real' } }]) {
      const normalized = await buildProfileTaskResult({ response, mapping, operation: mode.create, request, wantedKind: 'image', taskIdFallback: 'local' });
      expect(normalized.result.id).toBe('task_real');
      expect(normalized.providerMeta.task_id).toBe('task_real');
    }
    expect(extractTaskId({ data: [{ task_id: 'one' }, { task_id: 'two' }] })).toBe('');
    const urls = [0, 1, 2, 3].map(index => 'https://cdn.example.com/image-' + index + '.png');
    const normalized = await buildProfileTaskResult({ response: { data: { id: 'task_real', status: 'completed', result: { images: [{ url: urls }] } } }, mapping, operation: mode.query!, request, wantedKind: 'image', taskIdFallback: 'task_real' });
    expect(normalized.result.status).toBe('succeeded');
    expect(normalized.result.assets.map(asset => asset.url)).toEqual(urls);
  });

  it('keeps ext version, uppercase resolution, count and ratio visible and on the wire', () => {
    const ext = model('gpt-image-2.5-ext');
    const candidate = apimartAdapter(vendor, [ext])!.models[0];
    const meta = { parameters: candidate.parameters, adapter: { configuredRevision: 'fixture' } };
    const [option] = toCatalogModelOptions([{ ...ext, meta }]);
    const controls = resolveRenderedControls(option, {}, true, false);
    expect(controls.map(control => control.key)).toEqual(['version', 'size', 'resolution', 'n']);
    expect(controls.find(control => control.key === 'resolution')?.options).toEqual(expect.arrayContaining([expect.objectContaining({ value: '4K' })]));
    const built = buildProfileHttpRequest({ vendor, model: ext, apiKey: 'fixture-only', operation: candidate.modes[0].create,
      request: { kind: 'text_to_image', prompt: 'fixture', extras: { version: 'sunburst', size: '9:16', resolution: '4K', n: 2 } } });
    expect(built.body).toMatchObject({ model: 'gpt-image-2.5-ext', version: 'sunburst', size: '9:16', resolution: '4K', n: 2 });
    expect(built.body).not.toHaveProperty('quality');
  });

  it('reuses the builder for a different provider with different fields and query paths', () => {
    const other = { ...vendor, key: 'other', baseUrlHint: 'https://other.example' };
    const otherModel = { ...model('future-image'), vendorKey: 'other' };
    const candidate = asyncImageAdapter({ model: otherModel,
      metadata: { id: 'future-image', parameters: { method: 'POST', endpoint: '/jobs', input_schema: { properties: { ratio: { type: 'string', enum: ['1:1', '3:2'] }, webhook: { type: 'string' } } } } },
      create: { method: 'POST', path: '/jobs', body: { prompt: '{{request.prompt}}' }, response_mapping: { task_id: 'job' } },
      query: { method: 'GET', path: '/jobs/{{providerMeta.task_id}}', response_mapping: { assets: 'outputs[*].url' } }, statusMapping: { succeeded: ['done'] }, sourceUrls: [],
    });
    const built = buildProfileHttpRequest({ vendor: other, model: otherModel, apiKey: 'fixture-only', operation: candidate.modes[0].create, request: { kind: 'text_to_image', prompt: 'fixture', extras: { ratio: '3:2' } } });
    expect(built.url).toBe('https://other.example/jobs');
    expect(built.body).toEqual({ prompt: 'fixture', ratio: '3:2' });
    expect(candidate.parameters?.map(control => control.key)).toEqual(['ratio']);
  });

  it('upgrades existing failed imports offline, preserves disable choices and is idempotent', () => {
    const original: CatalogState = { version: 8, vendors: [vendor], models: ['midjourney', 'gpt-image-2.5-ext'].map((key, index) => ({ ...model(key), enabled: index === 0, meta: { adapter: { state: 'failed', error: 'old failure' } } })), mappings: [], apiKeysByVendor: {} };
    const migrated = migrateDocumentedAdapters(original, 'fixed-time');
    expect(original.mappings).toEqual([]);
    expect(migrated.mappings).toHaveLength(4);
    expect(migrated.models.map(entry => entry.enabled)).toEqual([true, false]);
    expect(migrated.models[0].meta).toMatchObject({ adapter: { state: 'configured', lastVerification: { state: 'failed' } } });
    expect(migrateDocumentedAdapters(migrated, 'later')).toEqual(migrated);
  });

  it('does not reinterpret custom routes or their existing controls during migration', () => {
    const mj = { ...model('midjourney'), meta: { parameters: [{ key: 'custom_size', type: 'text' }] } };
    const original: CatalogState = { version: 8, vendors: [vendor], models: [mj], apiKeysByVendor: {}, mappings: [{
      id: 'custom', vendorKey: vendor.key, modelKey: mj.modelKey, name: 'Custom', taskKind: 'text_to_image', enabled: false,
      create: { method: 'POST', path: '/my-custom-route' }, createdAt: '', updatedAt: '',
    }] };
    expect(migrateDocumentedAdapters(original, 'later')).toEqual(original);
  });
});

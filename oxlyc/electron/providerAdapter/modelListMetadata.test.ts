import { describe, expect, it } from 'vitest';
import { parseModelListMetadata, modelSchemaControls, withModelSchema } from './modelListMetadata';
import { completeApimartImage25Schema } from './apimartImage25Schema';
import type { AdapterModelDraft } from './types';
import { parseModelParameterControls } from '../../src/config/modelCatalogMeta';

describe('model-list parameter metadata', () => {
  it('preserves provider-declared reasoning levels without inventing a generic ladder', () => {
    expect(parseModelListMetadata(JSON.stringify({ data: [{ id: 'deepseek-flash', effort: { supported_levels: ['low', 'high', 'max', 'high', 4, 'bad level'] } }] })))
      .toEqual([{ id: 'deepseek-flash', reasoningEfforts: ['low', 'high', 'max'] }])
  })
  it.each(['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst'])('binds %s controls to the actual request and renderer', id => {
    const metadata = completeApimartImage25Schema({ id });
    const draft: AdapterModelDraft = { modelKey: id, labelZh: id, kind: 'image', modes: [{ taskKind: 'text_to_image',
      create: { method: 'POST', path: '/images/generations', body: { model: '{{model.modelKey}}', prompt: '{{request.prompt}}', size: '{{request.params.ratio}}', n: 1 } }, sourceUrls: [] }] };
    const result = withModelSchema(draft, metadata);
    const controls = parseModelParameterControls({ parameters: result.parameters });
    expect(controls.find(item => item.key === 'ratio')?.options.map(item => item.value)).toContain('16:9');
    expect(controls.find(item => item.key === 'resolution')?.options.map(item => item.value)).toEqual(['1k', '2k', '4k']);
    expect(controls.find(item => item.key === 'quality')?.options.map(item => item.value)).toContain('max');
    expect(controls.find(item => item.key === 'n')).toMatchObject({ type: 'number', min: 1, max: 4, defaultValue: 1 });
    expect(result.modes[0].create.body).toMatchObject({ n: '{{request.params.n}}', resolution: '{{request.params.resolution}}', size: '{{request.params.ratio}}' });
  });

  it('preserves upstream bounds and ignores complex inputs and routing fields', () => {
    const [metadata] = parseModelListMetadata(JSON.stringify({ data: [{ id: 'new-model', category: 'image', parameters: { input_schema: { properties: {
      n: { type: 'integer', minimum: 1, maximum: 2, default: 1 },
      model: { type: 'string' }, image_urls: { type: 'array' }, callback_url: { type: 'string' },
    } } } }] }));
    expect(modelSchemaControls(metadata)).toEqual([{ key: 'n', label: '生成数量', type: 'number', min: 1, max: 2, step: 1, default: 1 }]);
  });

  it('never adds fields to a different endpoint or invents schemas for another version', () => {
    const metadata = completeApimartImage25Schema({ id: 'gpt-image-2.5-flare' });
    const draft: AdapterModelDraft = { modelKey: metadata.id, labelZh: '', kind: 'image', modes: [{ taskKind: 'text_to_image', create: { method: 'POST', path: '/different', body: {} }, sourceUrls: [] }] };
    expect(withModelSchema(draft, metadata)).toBe(draft);
    expect(completeApimartImage25Schema({ id: 'gpt-image-2' })).toEqual({ id: 'gpt-image-2' });
  });

  it('preserves explicit ext constraints and distinguishes required from optional fields', () => {
    const metadata = completeApimartImage25Schema({ id: 'gpt-image-2.5-ext', parameters: { input_schema: {
      required: ['style'], properties: { n: { type: 'integer', maximum: 2 }, quality: { type: 'string' },
        style: { type: 'string' }, seed: { type: 'integer' } },
    } } });
    const controls = modelSchemaControls(metadata);
    expect(controls.find(control => control.key === 'n')).toMatchObject({ min: 1, max: 2 });
    expect(controls.find(control => control.key === 'quality')).toBeUndefined();
    expect(controls.find(control => control.key === 'style')).toMatchObject({ placeholder: '必填' });
    expect(controls.find(control => control.key === 'style')?.optional).toBeUndefined();
    expect(controls.find(control => control.key === 'seed')).toMatchObject({ optional: true, placeholder: '服务商默认' });
  });
});

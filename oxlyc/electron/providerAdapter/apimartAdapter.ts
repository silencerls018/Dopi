import { sourceText } from '../i18n/uiText'
import type { Model, Vendor } from '../catalog/types';
import { APIMART_IMAGE_QUERY_OP, APIMART_STATUS_MAPPING } from '../catalog/apimartVendor';
import { apimartImage25Adapter } from './apimartImage25Adapter';
import { asyncImageAdapter } from './asyncMediaAdapter';
import { isApimartEndpoint } from './apimartEndpoint';
import type { ModelListMetadata } from './modelListMetadata';
import type { ProviderAdapterDraft } from './types';

const MJ_SOURCE = 'https://docs.apimart.ai/en/api-reference/images/midjourney/imagine';
const MODEL_SOURCE = 'https://docs.apimart.ai/en/api-reference/texts/models/list';
const select = (values: string[], defaultValue?: string) => ({ type: 'string', enum: values, ...(defaultValue ? { default: defaultValue } : {}) });

/** Documented model-specific fields; this does not claim a live generation test. */
export function midjourneyMetadata(): ModelListMetadata {
  return { id: 'midjourney', category: 'image', parameters: {
    method: 'POST', endpoint: '/v1/midjourney/generations', source: MJ_SOURCE,
    input_schema: { type: 'object', properties: {
      size: { type: 'string', title: sourceText('aspectRatio'), default: '1:1', examples: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'],
        description: sourceText('chooseACommonAspectRatioOrEnterWidth') },
      version: select(['8.2', '8.1', '7', '6.1', '5.2', '5.1']),
      speed: select(['relax', 'fast', 'turbo'], 'relax'),
      quality: select(['0.25', '0.5', '1', '2']),
      style: { ...select(['raw']), title: sourceText('style'), description: sourceText('autoUsesTheDefaultStyleRawReducesAutomatic') },
      stylize: { type: 'integer', minimum: 0, maximum: 1000, title: sourceText('stylization'), description: sourceText('higherValuesIncreaseTheModelSArtisticStyling') },
      chaos: { type: 'integer', minimum: 0, maximum: 100, title: sourceText('variation'), description: sourceText('higherValuesIncreaseDifferencesAmongTheFourImages') },
      weird: { type: 'integer', minimum: 0, maximum: 3000, title: sourceText('weirdness'), description: sourceText('higherValuesProduceMoreUnusualCompositionsAndDetails') },
      seed: { type: 'integer', minimum: 0, maximum: 4294967295, title: sourceText('seed'), 'x-random-mode': 'omit',
        description: sourceText('aFixedSeedReusesInitialNoiseButDoes') },
      negative_prompt: { type: 'string', title: sourceText('excludeContent'), 'x-placeholder': '例如：模糊、文字、水印', description: sourceText('enterContentToExcludeOrLeaveBlank') },
      tile: { type: 'boolean', title: sourceText('seamlessTiling') },
      iw: { type: 'number', minimum: 0, maximum: 3, multipleOf: 0.1, title: sourceText('imageReferenceWeight'), description: sourceText('appliesOnlyWithReferenceImagesHigherValuesIncrease') },
    } },
  } };
}

/** APIMart's async protocol, with documented model overlays where discovery is sparse. */
export function apimartAdapter(vendor: Vendor, models: Model[]): ProviderAdapterDraft | null {
  if (!isApimartEndpoint(vendor.baseUrlHint || '') || vendor.authType !== 'bearer' || !models.length) return null;
  const drafts: ProviderAdapterDraft['models'] = [];
  const sources: ProviderAdapterDraft['sources'] = [];
  for (const model of models) {
    const image25 = apimartImage25Adapter(vendor, [model]);
    if (image25) { drafts.push(...image25.models); sources.push(...image25.sources); continue; }
    const mj = model.kind === 'image' && model.modelKey === 'midjourney';
    const metadata = mj ? midjourneyMetadata() : (model.meta as { modelListMetadata?: ModelListMetadata } | undefined)?.modelListMetadata;
    // Do not infer an executable protocol from an image-like name alone.
    if (model.kind !== 'image' || !metadata || (!mj && (metadata.parameters?.endpoint !== '/v1/images/generations' || metadata.parameters?.method !== 'POST'))) return null;
    const source = mj ? MJ_SOURCE : MODEL_SOURCE;
    sources.push({ url: source, evidence: 'Documented asynchronous image submission and GET /v1/tasks/{task_id}; not a live verification.' });
    drafts.push({ ...asyncImageAdapter({
      model, metadata, sourceUrls: [source],
      create: {
        method: 'POST', path: mj ? '/v1/midjourney/generations' : '/v1/images/generations',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': '{{request.params.idempotencyKey}}' },
        body: { ...(mj ? {} : { model: '{{model.modelKey}}' }), prompt: '{{request.prompt}}' },
        response_mapping: { task_id: ['data.id', 'data.0.task_id', 'id', 'task_id'] },
        provider_meta_mapping: { task_id: ['data.id', 'data.0.task_id', 'id', 'task_id'] },
      },
      query: APIMART_IMAGE_QUERY_OP, statusMapping: APIMART_STATUS_MAPPING,
      ...(mj || metadata.capability_tags?.includes('Image to Image') ? { referenceParam: 'image_urls' } : {}),
      testParams: mj ? { size: '1:1', speed: 'relax' } : { n: 1 },
    }), ...(mj ? { fixedOutputCount: 4 } : {}) });
  }
  return { provider: { baseUrl: vendor.baseUrlHint!, authType: 'bearer' }, sources: [...new Map(sources.map(source => [source.url, source])).values()], models: drafts };
}

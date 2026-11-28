import type { Model, Vendor } from '../catalog/types';
import { APIMART_CREATE_TASK_ID_PATH, APIMART_IMAGE_QUERY_OP, APIMART_STATUS_MAPPING } from '../catalog/apimartVendor';
import { completeApimartImage25Schema } from './apimartImage25Schema';
import { type ModelListMetadata } from './modelListMetadata';
import type { ProviderAdapterDraft } from './types';
import { asyncImageAdapter } from './asyncMediaAdapter';
import { isApimartEndpoint } from './apimartEndpoint';

const SOURCE = 'https://docs.apimart.ai/en/api-reference/images/gpt-image-2.5/generation';

/** Known and documented protocol: no web crawl or AI compiler is needed. */
export function apimartImage25Adapter(vendor: Vendor, models: Model[]): ProviderAdapterDraft | null {
  if (!isApimartEndpoint(vendor.baseUrlHint || '') || vendor.authType !== 'bearer') return null;
  if (!models.length || !models.every(model => model.kind === 'image' && /^gpt-image-2\.5-(flare|sunburst|ext)$/.test(model.modelKey))) return null;
  return {
    provider: { baseUrl: vendor.baseUrlHint!, authType: 'bearer' },
    sources: [{ url: SOURCE, evidence: 'Both models use asynchronous POST /v1/images/generations; image_urls enables editing; GET /v1/tasks/{task_id} retrieves results.' },
      ...(models.some(model => model.modelKey === 'gpt-image-2.5-ext') ? [{ url: 'https://docs.apimart.ai/en/api-reference/images/gpt-image-2.5-ext/generation', evidence: 'Ext uses version flare/sunburst, uppercase resolution, and response version 2026-07-27 returns data.id for polling.' }] : []),
    ],
    models: models.map(model => {
      const ext = model.modelKey === 'gpt-image-2.5-ext';
      const source = ext ? 'https://docs.apimart.ai/en/api-reference/images/gpt-image-2.5-ext/generation' : SOURCE;
      const taskIdPath = ext ? 'data.id' : APIMART_CREATE_TASK_ID_PATH;
      const metadata = (model.meta as { modelListMetadata?: ModelListMetadata } | undefined)?.modelListMetadata;
      return asyncImageAdapter({
          model, metadata: completeApimartImage25Schema({ ...metadata, id: model.modelKey }),
          create: {
            method: 'POST', path: '/v1/images/generations',
            headers: { Authorization: 'Bearer {{user_api_key}}', 'Content-Type': 'application/json', 'Idempotency-Key': '{{request.params.idempotencyKey}}',
              ...(ext ? { 'X-APIMart-Response-Version': '2026-07-27' } : {}),
            },
            body: { model: '{{model.modelKey}}', prompt: '{{request.prompt}}' },
            response_mapping: { task_id: taskIdPath },
            provider_meta_mapping: { task_id: taskIdPath },
          },
          query: APIMART_IMAGE_QUERY_OP, statusMapping: APIMART_STATUS_MAPPING,
          testParams: ext ? { size: '1:1', resolution: '1K', version: 'flare', n: 1 } : { size: '1:1', resolution: '1k', quality: 'low', n: 1 },
          referenceParam: 'image_urls',
          sourceUrls: [source],
      });
    }),
  };
}

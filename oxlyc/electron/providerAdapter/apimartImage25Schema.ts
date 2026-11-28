import type { ModelListMetadata } from './modelListMetadata';

// Documented fallback when a newly listed model still has only a base schema.
// https://docs.apimart.ai/en/api-reference/images/gpt-image-2.5/generation (2026-09-10)
export function completeApimartImage25Schema(metadata: ModelListMetadata): ModelListMetadata {
  // Ext has its own documented contract: uppercase resolution, version selector, no quality field.
  const ext = metadata.id === 'gpt-image-2.5-ext';
  if (!ext && !['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst'].includes(metadata.id)) return metadata;
  const parameters = metadata.parameters || {};
  const schema = parameters.input_schema as { properties?: Record<string, unknown> } | undefined;
  const fallback = ext ? {
      version: { type: 'string', enum: ['flare', 'sunburst'], default: 'flare' },
      size: { type: 'string', enum: ['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '5:4', '4:5', '21:9'], default: 'auto' },
      resolution: { type: 'string', enum: ['1K', '2K', '4K'], default: '1K' },
      n: { type: 'integer', minimum: 1, maximum: 4, default: 1 },
  } : {
    size: { type: 'string', enum: ['auto', '1:1', '3:2', '2:3', '4:3', '3:4', '5:4', '4:5', '16:9', '9:16', '2:1', '1:2', '21:9', '9:21', '3:1', '1:3'], default: 'auto' },
    resolution: { type: 'string', enum: ['1k', '2k', '4k'], default: '1k' },
    quality: { type: 'string', enum: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'], default: 'auto' },
    n: { type: 'integer', minimum: 1, maximum: 4, default: 1 },
  };
  const properties = { ...schema?.properties };
  // The generic list has advertised quality for ext, but its endpoint does not accept it.
  if (ext) delete properties.quality;
  for (const [key, value] of Object.entries(fallback)) {
    const supplied = properties[key];
    properties[key] = { ...value, ...(supplied && typeof supplied === 'object' ? supplied : {}) };
  }
  return { ...metadata, category: 'image', parameters: {
    method: 'POST', endpoint: '/v1/images/generations', ...parameters,
    input_schema: { type: 'object', ...schema, properties },
  } };
}

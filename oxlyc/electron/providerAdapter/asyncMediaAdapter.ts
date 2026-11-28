import type { HttpOperation, Model } from '../catalog/types';
import { withModelSchema, type ModelListMetadata } from './modelListMetadata';
import type { AdapterModelDraft } from './types';

/** Declarative protocol shared by providers; no provider/model names in execution or UI. */
export function asyncImageAdapter(input: {
  model: Model;
  metadata?: ModelListMetadata;
  create: HttpOperation;
  query: HttpOperation;
  statusMapping: Record<string, string[]>;
  referenceParam?: string;
  testParams?: Record<string, unknown>;
  sourceUrls: string[];
}): AdapterModelDraft {
  const kinds = input.referenceParam ? ['text_to_image', 'image_edit'] as const : ['text_to_image'] as const;
  return withModelSchema({
    modelKey: input.model.modelKey, labelZh: input.model.labelZh || input.model.modelKey, kind: 'image',
    modes: kinds.map(taskKind => ({
      taskKind,
      create: { ...input.create, body: {
        ...(input.create.body as Record<string, unknown> || {}),
        // Canvas and headless requests share referenceImages; only the wire field varies.
        ...(taskKind === 'image_edit' ? { [input.referenceParam!]: '{{request.params.reference_images}}' } : {}),
      } },
      query: input.query, statusMapping: input.statusMapping,
      ...(taskKind === 'image_edit' ? { referenceParam: 'referenceImages', referenceShape: 'array' as const } : {}),
      testParams: input.testParams, sourceUrls: input.sourceUrls,
    })),
  }, input.metadata);
}

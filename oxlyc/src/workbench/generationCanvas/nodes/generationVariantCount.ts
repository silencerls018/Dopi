import { hasProtocolParameterControls, parseModelParameterControls } from '../../../config/modelCatalogMeta'
import { parameterGroup } from './groupedParameterModel'

export const GENERATION_VARIANT_COUNTS = [1, 2, 3, 4] as const

export type GenerationVariantCount = (typeof GENERATION_VARIANT_COUNTS)[number]

export function fixedGenerationOutputCount(meta: unknown): number | undefined {
  const count = (meta as { fixedOutputCount?: unknown } | null)?.fixedOutputCount
  return typeof count === 'number' && Number.isInteger(count) && count > 0 && count <= 100 ? count : undefined
}

export function effectiveGenerationVariantCount(requested: GenerationVariantCount, modelMeta: unknown): GenerationVariantCount {
  return providerManagesOutputCount(modelMeta) ? 1 : requested
}

export function providerManagesOutputCount(meta: unknown): boolean {
  return Boolean(fixedGenerationOutputCount(meta) || hasProtocolParameterControls(meta)
    && parseModelParameterControls(meta).some(control => parameterGroup(control) === 'count'))
}

export function parseGenerationVariantCount(value: string): GenerationVariantCount {
  const parsed = Number(value)
  return GENERATION_VARIANT_COUNTS.find((count) => count === parsed) ?? 1
}

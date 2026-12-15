import {
  deriveModelCatalogStatus,
  useModelOptions,
  useModelOptionsState,
  type ModelOptionsState,
} from '../../../config/useModelOptions'
import type { ModelOption } from '../../../config/models'
import type { GenerationNodeKind } from '../model/generationCanvasTypes'
import { getGenerationNodeCatalogKind } from '../model/generationNodeKinds'

export { findModelOptionByIdentifier } from '../../../config/useModelOptions'

export function useGenerationModelOptions(kind: GenerationNodeKind): ModelOption[] {
  return useModelOptions(getGenerationNodeCatalogKind(kind))
}

export function useGenerationModelOptionsState(kind: GenerationNodeKind): ModelOptionsState {
  return useModelOptionsState(getGenerationNodeCatalogKind(kind))
}

export function deriveGenerationModelCatalogStatus(kind: GenerationNodeKind, state: ModelOptionsState) {
  return deriveModelCatalogStatus({
    kind: getGenerationNodeCatalogKind(kind),
    options: state.options,
    health: state.health,
    error: state.error,
    healthError: state.healthError,
    loading: state.loading,
  })
}

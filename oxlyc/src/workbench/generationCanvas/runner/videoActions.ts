import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import {
  buildCatalogTaskRequest,
  runCatalogGenerationTask,
  type CatalogTaskActionOptions,
} from './catalogTaskActions'

export type GenerateVideoOptions = CatalogTaskActionOptions

export const buildVideoGenerationRequest = buildCatalogTaskRequest

export async function generateVideo(
  node: GenerationCanvasNode,
  options: GenerateVideoOptions = {},
): Promise<GenerationNodeResult> {
  return runCatalogGenerationTask(node, options)
}

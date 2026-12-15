import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import {
  runCatalogGenerationTask,
  type CatalogTaskActionOptions,
} from './catalogTaskActions'

export type GenerateImageOptions = CatalogTaskActionOptions

export async function generateImage(
  node: GenerationCanvasNode,
  options: GenerateImageOptions = {},
): Promise<GenerationNodeResult> {
  return runCatalogGenerationTask(node, options)
}

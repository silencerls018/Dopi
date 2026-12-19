import { useCrewActivity } from '../ai/useCrewActivity'
import { useDirectorPromptCanvasDelivery } from './useDirectorPromptCanvasDelivery'
import { useProductionDesignCanvasDelivery } from './useProductionDesignCanvasDelivery'

/** One project snapshot. Each recipient owns its saves, retries and receipts. */
export function useCrewCanvasDelivery(projectId: string): void {
  const activity = useCrewActivity(projectId, 'creation')
  useDirectorPromptCanvasDelivery(projectId, activity)
  useProductionDesignCanvasDelivery(projectId, activity)
}

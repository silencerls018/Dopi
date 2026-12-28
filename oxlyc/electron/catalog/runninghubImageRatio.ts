import { isDeepStrictEqual } from 'node:util'
import { isJsonRecord, type JsonRecord } from '../jsonUtils'
import { isImageTask } from '../shared/canvasImageReceipt'
import { isRequestedImageRatio, portraitPixelSize } from '../shared/imagePortraitRatios'
import type { TaskRequest } from '../tasks/taskRequest'
import { isRunningHubSeedreamEndpoint, RUNNINGHUB_IMAGE_CURATED_MAPPINGS } from './runninghubImages'
import type { HttpOperation } from './types'

/** RunningHub Seedream 4.5 (api-448183229 / api-448183201): resolution overrides width and height.
 * Project at render time so persisted copies and newly synced registry entries use the same wire format. */
export function runningHubImageRatioOperation(operation: HttpOperation, request: TaskRequest): HttpOperation {
  const ratio = request.extras?.aspect_ratio
  if (!isImageTask(request.kind) || !isRequestedImageRatio(ratio) || !isRunningHubSeedreamEndpoint(operation.path) ||
    operation.method !== 'POST' || !isJsonRecord(operation.body)) return operation
  if (operation.catalogSource !== 'runninghub-registry' && !RUNNINGHUB_IMAGE_CURATED_MAPPINGS.some(row =>
    row.taskKind === request.kind && row.create.path === operation.path && isDeepStrictEqual(row.create.body, operation.body))) {
    return operation
  }
  const high = String(request.extras?.resolution).toLowerCase() === '4k'
  // At 4K round down so 9:21 stays within the model's 4096² pixel budget.
  const size = portraitPixelSize(ratio, high ? 4096 ** 2 : 2048 ** 2, 'x', high ? Math.floor : Math.round)
  const [width, height] = size.split('x').map(Number)
  const body: JsonRecord = { ...operation.body, width, height }
  delete body.resolution
  return { ...operation, body }
}

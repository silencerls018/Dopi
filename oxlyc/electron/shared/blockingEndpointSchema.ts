import { c0Control } from './textCharacters'
import { z } from 'zod'

const shotId = z.string().trim().min(1).max(350).refine(s => !(s in Object.prototype) && !c0Control.test(s) && s !== 'scene-default')
const start = z.union([z.enum(['A', 'B', 'script', 'none']), z.object({ fromShotId: shotId }).strict()])
const end = z.enum(['A', 'B', 'script', 'start', 'none'])

export const blockingEndpointRecordSchema = z.record(shotId, z.object({ start: start.optional(), end: end.optional() }).strict())
export const blockingEndpointPatchSchema = z.record(shotId, z.object({
  start: start.nullable().optional(),
  end: end.nullable().optional(),
}).strict().nullable())

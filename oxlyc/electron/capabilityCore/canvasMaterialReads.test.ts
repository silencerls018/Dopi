import { expect, it } from 'vitest'
import { DRAMA_ANALYSIS_METHOD } from '../shared/dramaAnalysisTool'
import { ASSET_PROMPT_REWRITE_METHOD } from '../shared/assetPromptRewriteTool'
import { CanvasMaterialReads } from './canvasMaterialReads'

it('stops a round-robin EOF loop per page without blocking new pages, another task, or a later review', () => {
  const reads = new CanvasMaterialReads()
  const page = (path: string, offset = 12, taskId = 'A', now = 0) =>
    reads.check(DRAMA_ANALYSIS_METHOD, { action: 'material', taskId, path, offset }, now)
  for (let round = 0; round < 4; round++) for (let i = 0; i < 5; i++) page(String(i))
  for (let i = 0; i < 5; i++) expect(() => page(String(i))).toThrow('重复读取')
  for (let i = 1; i <= 600; i++) page('0', 12 + i)
  page('0', 12, 'B')
  page('0', 12, 'A', 12_001)
})

it.each([[ASSET_PROMPT_REWRITE_METHOD, 'read_card'], [ASSET_PROMPT_REWRITE_METHOD, 'material'],
  ['canvas.skill', 'read'], ['canvas.attachment', 'read']])('limits duplicate %s %s, releases after progress and tolerates a changed version', (method, action) => {
  const reads = new CanvasMaterialReads()
  const args = { action, assetId: 'a', attachmentId: 'd', name: 'x', version: 'v1' }
  for (let i = 0; i < 4; i++) reads.check(method, args, 0)
  expect(() => reads.check(method, { ...args, offset: 0 }, 100)).toThrow('重复读取')
  reads.check(method, { ...args, version: 'v2' }, 100)
  reads.check(ASSET_PROMPT_REWRITE_METHOD, { action: 'submit' })
  reads.check(method, args, 101)
})

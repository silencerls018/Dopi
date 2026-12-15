import { expect, it } from 'vitest'
import { DRAMA_ANALYSIS_TOOL } from '../../../../electron/shared/dramaAnalysisTool'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { dramaContinuationContext } from './dramaContinuationContext'

const first = 'a'.repeat(64), second = 'b'.repeat(64)
const user = (content: string): WorkbenchAiMessage => ({ id: 'u', role: 'user', content })
function reply(...items: [string, string][]): WorkbenchAiMessage {
  return { id: 'a', role: 'assistant', content: '', canvasActivity: items.map(([dramaTaskId, message], index) => ({
    id: String(index), toolName: DRAMA_ANALYSIS_TOOL, label: '全剧资产分析', status: 'done', dramaTaskId, message,
  })) }
}
it('uses the latest incomplete receipt of the same conversation across an interrupted continue turn', () => {
  const context = dramaContinuationContext('继续！', [user('拆资产'), reply([first, '已交稿 4 / 5 段']), user('请继续'), reply()])
  expect(context).toContain(first)
})
it('keeps distinct candidates and drops a task when its latest receipt confirms completion', () => {
  const unfinished = reply([first, '已交稿 1 / 5 段'], [second, '已交稿 3 / 5 段'])
  expect(dramaContinuationContext('继续', [unfinished])).toContain(JSON.stringify([first, second]))
  const finished = reply([first, '已交稿 1 / 5 段'], [first, '已交稿 5 / 5 段'])
  expect(dramaContinuationContext('继续', [finished])).toBe('')
})
it('leaves unrelated conversations, commands and assistant prose alone', () => {
  const recent = reply([first, '已交稿 1 / 5 段'])
  expect(dramaContinuationContext('继续', [recent, user('把节点排成一行'), reply()])).toBe('')
  expect(dramaContinuationContext('继续给选中节点出图', [recent])).toBe('')
  expect(dramaContinuationContext('继续', [{ ...reply(), content: '继续处理 taskId=' + first }])).toBe('')
  expect(dramaContinuationContext('继续', [reply(['invalid', '已交稿 4 / 5 段'])])).toBe('')
})

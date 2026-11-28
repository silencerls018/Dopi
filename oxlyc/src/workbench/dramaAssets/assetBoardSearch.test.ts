import { expect, it } from 'vitest'
import { matchesBoardSearch } from './assetBoardSearch'
import type { DramaAsset } from './model'

it('finds a renamed asset by its old name, scene or visible production status', () => {
  const room: DramaAsset = {
    id: 'room', name: '新闻编辑室15', canonicalName: '新闻编辑室', referenceAliases: ['编辑部'],
    category: 'scene', subject: '', subjectId: '', sourceName: '', prompt: '', sourcePrompt: '',
    scope: '', variant: '夜', isLead: false, archived: false, dependencies: [], states: [],
    usages: [{ sceneId: '1-15', sceneName: '截稿前', roleKey: '', roleName: '', fragment: '', fit: '', state: '' }],
  }
  const failed = { status: 'failed' as const, history: [] }
  for (const query of ['编辑部', '夜', '1-15', '截稿', '生成失败']) expect(matchesBoardSearch(room, failed, query)).toBe(true)
  expect(matchesBoardSearch(room, failed, '已定稿')).toBe(false)
  expect(matchesBoardSearch(room, undefined, '待生成')).toBe(true)
})

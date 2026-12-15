import { expect, it } from 'vitest'
import { analysisTrace } from './crewAnalysis'
import type { CrewWork } from './crewWorkStore'
import { crewWorkView } from './crewWorkView'

const current = { status: 'waiting', roles: ['director', 'acting'], workRef: 'new-ref', snapshotIsCurrent: false, issues: [] }
function scene(notes = '人物不能提前知道结果。'): CrewWork {
  return {
    schema: 'crew-work/v1', templateVersion: 2, coverageVersion: 1, continuityVersion: 1,
    scope: { projectId: 'P', sceneId: 'S', runId: 'R' }, sceneLabel: '楼梯', createdAt: '2026-12-12',
    source: { path: '剧本.md', startLine: 10, endLine: 11 }, snapshotPath: 'snapshot.txt', sourceText: '一封来信。\n沉默。',
    sources: {
      director: { role: 'director', revision: 1, payload: {
        parentShotIds: ['D1', 'D2'], shotBriefs: [{ id: 'D1', contextId: '甲', summary: '检查封口' }],
        handoff: { source: { path: 'snapshot.txt' }, synopsis: '等待来信', notes, analysis: [
          { source: { startLine: 10, endLine: 10, quote: '一封来信。' }, interpretation: '迟来的信', intent: '看清邮戳', parentShotIds: ['D1'] },
          { source: { startLine: 11, endLine: 11, quote: '沉默。' }, interpretation: '惊讶', intent: '留住反应', parentShotIds: ['D1', 'D2'] },
        ] },
      } },
      acting: { role: 'acting', revision: 2, payload: { planVersion: 'private-plan', events: [
        { id: 'E1', parentShotId: 'D1', text: '甲把信对着灯照。', estSeconds: 3, timingBasis: '动作重叠' },
      ] } },
      art: { role: 'art', revision: 3, payload: { assets: [
        { id: 'card', name: '信', variant: '', view: '正面', category: 'prop', prompt: '信封边缘泛黄。' },
      ] } },
      cinematography: { role: 'cinematography', revision: 4, payload: { shots: [
        { id: 'S1', parentShotId: 'D1', eventIds: ['E1'], duration: 3, lens: '长焦', framing: '近景', movement: '短促横移',
          foreground: '扶手', midground: '信封', background: '灯', endFraming: '特写', sound: '细纸响', lighting: '背光', lightingChange: '稳定' },
      ] } },
    },
  }
}

it('keeps creative material once, references overlapping analysis rows by ID and leaves submit history intact', () => {
  const work = scene(), before = structuredClone(work)
  const { content, full } = crewWorkView(work, 'cinematography', current)
  expect(content).toBe(full)
  for (const text of ['看清邮戳', '惊讶', '甲把信对着灯照。', '信封边缘泛黄。', '短促横移', '检查封口', '动作重叠']) {
    expect(content.split(text)).toHaveLength(2)
  }
  expect(content).toContain(JSON.stringify(current))
  expect(content).not.toContain('# 本场准确原文')
  expect(content).toContain('# 本岗已保存创作')
  const index = content.split('# 原文到表演及镜头的落实记录')[1]
  expect(JSON.parse(index.slice(index.indexOf('[')))).toEqual([
    { parentShotId: 'D1', analysis: [1, 2], eventIds: ['E1'], shotIds: ['S1'] },
    { parentShotId: 'D2', analysis: [2], eventIds: [], shotIds: [] },
  ])
  const actor = crewWorkView(work, 'acting', current)
  expect(actor.full).toContain(work.sourceText)
  expect(actor.full).not.toContain('private-plan')
  expect(actor.full.split('甲把信对着灯照。')).toHaveLength(2)
  expect(work).toEqual(before)
  expect(analysisTrace(work.sources, work.source)[1]).toMatchObject({
    performance: [{ text: '甲把信对着灯照。' }], cinematography: [{ movement: '短促横移' }],
  })
})

it('returns medium-length handoffs in full without cutting a role off before the formal events', () => {
  const { content, full } = crewWorkView(scene('备注。\n'.repeat(4000)), 'cinematography', current)
  expect(full.length).toBeGreaterThan(16_000)
  expect(content).toBe(full)
  expect(content).toContain('甲把信对着灯照。')
})

it('continues a long file exactly at the first unread heading and preserves parseable creative records', () => {
  const work = scene('第一段\n第二段。\n'.repeat(3500))
  const { full, content, note } = crewWorkView(work, 'cinematography', current)
  expect(content).toContain('performanceTimeline')
  expect(content).not.toContain('第一段')
  const offset = Number(note.match(/offset=(\d+)/)?.[1])
  const rest = full.split('\n').slice(offset - 1).join('\n')
  expect(rest.startsWith('# 导演梗概与阐述')).toBe(true)
  expect(content + rest).toBe(full)
  expect(full).toContain(work.sources.director!.payload.handoff!.notes)
  expect(JSON.parse(rest.split('# 原文依据与表达意图')[1].split('# 导演分镜与空间')[0])).toEqual(work.sources.director!.payload.handoff!.analysis)
})

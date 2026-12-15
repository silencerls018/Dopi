import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { digest, listAnalysisTasks, readAnalysisTask, type AnalysisTask } from './analysisStore'
import { writeDramaDocument } from './libraryStore'

const projectId = 'library'
const unit = (text: string) => ({ id: digest(text), label: text, episode: '', text })
const original: AnalysisTask = {
  version: 1, projectId, taskId: digest('earlier run'), revision: 5, updatedAt: 100,
  skillId: 'table', skillSha: 'table-sha', skillVersion: 'v1', mode: 'full', isWhole: true,
  sourceRef: { sourceCanvasId: 'canvas', sourceNodeId: 'script' }, scope: '第一集',
  profile: { mode: 'external', source: '电影质感', fingerprint: 'source' },
  promptSource: '电影质感', promptSkillId: 'film', materials: [], attachments: [], rules: '',
  total: 1, completed: 0, units: [unit('1-1 车站\n1-2 车厢')], status: 'collecting', receipts: {}, raw: null,
  failedFinal: { payload: {}, error: '标题未匹配' },
}
const newer: AnalysisTask = {
  ...original, taskId: digest('subsequent run'), status: 'ready', completed: 2, total: 2, updatedAt: 200,
  units: [unit('1-1　车站'), unit('1-2 车厢')], failedFinal: undefined,
}
let root: string
function write(task: AnalysisTask) {
  fs.writeFileSync(path.join(root, '.oxlyc', 'drama-analysis', task.taskId + '.json'), JSON.stringify(task))
}
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-analysis-history-'))
  fs.mkdirSync(path.join(root, '.oxlyc', 'drama-analysis'), { recursive: true })
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

it('groups a failed whole-script attempt only while a newer split result is published and never rewrites the older task', () => {
  write(original)
  write(newer)
  expect(listAnalysisTasks(root, projectId)[1].supersededByTaskId).toBeUndefined()
  writeDramaDocument(root, projectId, 0, { appliedAnalysisTasks: [newer.taskId] })
  const tasks = listAnalysisTasks(root, projectId)
  expect(tasks.map(t => t.status)).toEqual(['published', 'collecting'])
  expect(tasks[1]).toMatchObject({ taskId: original.taskId, supersededByTaskId: newer.taskId,
    finalReviewError: '标题未匹配', completed: 0, total: 1 })
  expect(readAnalysisTask(root, projectId, original.taskId)).toEqual(original)
  writeDramaDocument(root, projectId, 1, { appliedAnalysisTasks: [] })
  expect(listAnalysisTasks(root, projectId)[1].supersededByTaskId).toBeUndefined()
})

it('keeps ambiguous matches, other sources, changed instructions, newer work and awaiting-review drafts pending', () => {
  write(newer)
  writeDramaDocument(root, projectId, 0, { appliedAnalysisTasks: [newer.taskId] })
  const changes: Partial<AnalysisTask>[] = [
    { sourceRef: undefined }, { sourceRef: { sourceCanvasId: 'other', sourceNodeId: 'script' } },
    { sourceRef: { sourceCanvasId: 'canvas', sourceNodeId: 'different' } },
    { scope: '第一场' }, { isWhole: false }, { mode: 'analysis' }, { units: [unit('1-1 车站\n1-2 车厢（改）')] },
    { promptSkillId: 'other' }, { profile: { ...original.profile, fingerprint: 'another' } },
    { rules: '额外规则' }, { skillSha: 'another-table' }, { updatedAt: 200 }, { updatedAt: 300 },
    { status: 'analysis', completed: 1 }, { status: 'ready', completed: 1 },
  ]
  for (const change of changes) write({ ...original, ...change, taskId: digest(change) })
  const found = listAnalysisTasks(root, projectId)
  expect(found).toHaveLength(changes.length + 1)
  expect(found.filter(t => t.supersededByTaskId)).toEqual([])
})

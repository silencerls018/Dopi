import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it } from 'vitest'
import i18n from '../../i18n'
import type { ProjectAnalysisSummary } from '../../../electron/shared/drama/projectAnalysis'
import { libraryDialog } from '../../../electron/dramaAssets/libraryDialogText'
import { analysisContinuationPrompt, taskStatus, taskTitle } from './analysisTaskText'
import { flowCategory, flowLabel, flowSource, flowStatus } from './assetFlowLabels'
import { BreakdownDelivery } from './BreakdownDelivery'
import { BreakdownProgress } from './BreakdownProgress'
import { ImportIdentityChoices } from './ImportIdentityChoices'
import { LibraryBackupMenu } from './LibraryBackupMenu'
import { LibrarySession } from './librarySession'

const task: ProjectAnalysisSummary = {
  taskId: 'local', status: 'ready', mode: 'full', scope: '第 1 集', scriptTitle: '用户剧本',
  promptSource: '用户自选写法', total: 2, completed: 2, revision: 1, updatedAt: 10,
}

afterEach(async () => { await i18n.changeLanguage('zh-CN') })

it('changes task and progress labels without changing the script, skill or continuation prompt', async () => {
  const original = analysisContinuationPrompt(task)
  const render = () => renderToStaticMarkup(<BreakdownProgress job={{
    status: 'running', phase: 'checking', saved: null, engine: 'assistant', revision: 1,
    progress: '正在核对本段资产与剧本引文', error: '',
  }} />)
  expect(taskStatus(task)).toBe('待入库')
  expect(render()).toContain('正在核对回复')
  await i18n.changeLanguage('en')
  expect(taskStatus(task)).toBe('Ready to import')
  expect(taskTitle(task)).toBe('用户剧本 · 第 1 集')
  expect(render()).toContain('Checking assets and script excerpts')
  expect(render()).not.toMatch(/\p{Script=Han}/u)
  expect(flowStatus('本段已结束，但没有收到工作稿正文，请重试本段。')).toMatch(/Retry this segment/)
  expect(flowSource(task.promptSource)).toBe(task.promptSource)
  expect(flowLabel('第 {0} 段 · {1}', 2, '剧本 {0} $&')).toBe('Segment 2 · 剧本 {0} $&')
  expect(analysisContinuationPrompt(task)).toBe(original)
  await i18n.changeLanguage('zh-CN')
  expect(render()).toContain('正在核对本段资产与剧本引文')
  expect(flowLabel('已保存 {0} / {1} 条资产提示词', 2, 8)).toBe('已保存 2 / 8 条资产提示词')
})

it('keeps the library and native backup dialogs in the same language', async () => {
  const render = () => renderToStaticMarkup(<LibraryBackupMenu session={new LibrarySession('test')} doc={null} notify={() => {}} />)
  expect(render()).toContain('从备份恢复')
  expect(libraryDialog('添加写词 Skill 文件')).toBe('添加写词 Skill 文件')
  await i18n.changeLanguage('en')
  expect(render()).toContain('Restore backup')
  expect(libraryDialog('添加写词 Skill 文件')).toBe('Add writing skill file')
  expect(libraryDialog('exports/全剧资产库.dopi-assets.zip')).toBe('exports/Asset library.dopi-assets.zip')
  expect(libraryDialog('Dopi 全剧资产备份')).toBe('Dopi asset library backup')
})

it('localizes the draft and merge controls without translating asset names or prompt text', async () => {
  await i18n.changeLanguage('en')
  const raw = { assets: { 人物资产: [['主角', '第 1 集', '保留原文']] } }
  const panel = renderToStaticMarkup(<BreakdownDelivery raw={raw} />)
  expect(panel).toContain('View delivered asset prompts')
  expect(flowCategory('人物资产')).toBe('Characters')
  expect(raw.assets.人物资产[0]).toEqual(['主角', '第 1 集', '保留原文'])
  const merge = renderToStaticMarkup(<ImportIdentityChoices assets={[]} rules={[]} change={() => {}} />)
  expect(merge).toContain('Compare script excerpts')
  expect(merge).not.toMatch(/\p{Script=Han}/u)
})

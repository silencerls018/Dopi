import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { zhSceneBlocking, enSceneBlocking } from '../../i18n/locales/sceneBlocking'
import { zhSceneProduction, enSceneProduction } from '../../i18n/locales/sceneProduction'
import { SceneVideoReviewDialog } from '../production/SceneVideoReviewDialog'
import { BlockingBatchSceneRow } from './BlockingBatchSceneRow'
import { blockingIssue } from './blockingIssue'

vi.mock('../../design', () => ({
  DesignModal: ({ title, children }: { title: string; children: React.ReactNode }) => <section>{title}{children}</section>,
}))
vi.mock('../project/workbenchProjectSession', () => ({ persistActiveWorkbenchProjectNow: vi.fn() }))
vi.mock('../project/projectCanvasStore', () => ({
  useProjectCanvasStore: () => ({
    projectId: 'locale-test', activeCanvasId: 'other',
    canvases: [{ id: 'shot', name: '镜头 $&', snapshot: { nodes: [
      { id: 'video', title: '素材 #1', kind: 'video', position: { x: 0, y: 0 },
        result: { id: 'take', type: 'video', url: 'oxlyc-local://asset/locale-test/take.mp4' } },
    ] } }],
  }),
}))
vi.mock('../production/sceneVideoReview', async importOriginal => ({
  ...await importOriginal<typeof import('../production/sceneVideoReview')>(),
  useSceneVideoReview: () => ({ request: { projectId: 'locale-test', canvasId: 'shot', mode: 'review' } }),
}))

afterEach(async () => { await i18n.changeLanguage('zh-CN') })

it('localizes known saved issues without translating provider messages or changing script checks', async () => {
  const changed = '本场剧本已修改，请核对站位后重新采用图片。'
  const message = "Error invoking remote method 'blocking': Error: " + changed
  await i18n.changeLanguage('en')
  expect(blockingIssue(message)).toContain('The script changed.')
  expect(blockingIssue('供应商 ' + changed)).toBe('供应商 ' + changed)
  await i18n.changeLanguage('zh-CN')
  expect(blockingIssue(message)).toBe(changed)
})

it('has both languages and the same placeholder names for all scene UI strings', () => {
  const fields = (value: string) => (value.match(/{{\w+}}/g) ?? []).sort()
  for (const [zh, en] of [[zhSceneBlocking, enSceneBlocking], [zhSceneProduction, enSceneProduction]]) {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
    const source = new Map(Object.entries(zh))
    for (const [key, value] of Object.entries(en)) {
      expect(value, key).not.toMatch(/\p{Script=Han}/u)
      expect(fields(value), key).toEqual(fields(source.get(key)!))
    }
  }
})

it('switches phase labels and selection hints while keeping scene names intact', async () => {
  const render = () => renderToStaticMarkup(<BlockingBatchSceneRow
    row={{ sceneId: '01', name: '海滩', revision: 1, total: 2, missing: ['A', 'B'] }}
    selected={[]} available disabled={false} onSelect={() => {}} onRecover={() => {}} />)
  await i18n.changeLanguage('en')
  expect(render()).toContain('Opening')
  expect(render()).toContain('After movement')
  expect(render()).toContain('Select the opening image for this scene first')
  expect(render()).toContain('01 · 海滩')
  await i18n.changeLanguage('zh-CN')
  expect(render()).toContain('开场')
  expect(render()).toContain('走位后')
  expect(render()).toContain('请先勾选本场开场图')
})

it('renders scene review counts, clip controls and asset names in the active locale', async () => {
  const render = () => renderToStaticMarkup(<SceneVideoReviewDialog projectId="locale-test" />)
  await i18n.changeLanguage('en')
  const english = render()
  expect(english).toContain('Scene review · 镜头 $&amp;')
  expect(english).toContain('1 video shot · 1 clip ready for export')
  expect(english).toContain('Include 素材 #1 in playback and export')
  expect(english).toContain('Export available clips (ZIP)')
  expect(english).not.toContain('runtime.')
  await i18n.changeLanguage('zh-CN')
  expect(render()).toContain('场次审片 · 镜头 $&amp;')
  expect(render()).toContain('1 个视频镜头 · 1 段可导出')
  expect(render()).toContain('导出有结果的片段（ZIP）')
})

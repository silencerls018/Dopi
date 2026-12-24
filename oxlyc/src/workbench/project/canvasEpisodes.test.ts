import { afterEach, describe, expect, it } from 'vitest'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { canvasEpisodeLabel, canvasEpisodeNumber, canvasSceneNumber, groupCanvasEpisodes, nextCanvasSceneName } from './canvasEpisodes'
import { sceneCanvasTitle } from './projectCanvasIdentity'
import {
  createProjectCanvas, hydrateProjectCanvases, releaseProjectCanvases, serializeProjectCanvases, useProjectCanvasStore,
} from './projectCanvasStore'
import { normalizePayload } from './projectNormalize'
import { createDefaultWorkbenchProjectPayload, type ProjectGenerationCanvasEntry } from './projectRecordSchema'

function entries(...names: string[]): ProjectGenerationCanvasEntry[] {
  return names.map((name, i) => ({
    id: 'canvas-' + i, name, createdAt: i, updatedAt: i,
    snapshot: { nodes: [], edges: [], groups: [], selectedNodeIds: [] },
  }))
}

describe('分集导航', () => {
  it('按项目内首次出现分组，保留组内顺序、原始条目及重复编号', () => {
    const canvases = entries('2-3', '01-02', '封面', '第一集', '2-1', '1-2', '第一场')
    canvases[2].sceneSummary = '第1集第2场'
    const groups = groupCanvasEpisodes(Object.freeze(canvases))
    expect(groups.map(g => g.number)).toEqual([2, 1, null])
    expect(groups.map(g => g.scenes.map(s => s.id))).toEqual([
      ['canvas-0', 'canvas-4'], ['canvas-1', 'canvas-3', 'canvas-5'], ['canvas-2', 'canvas-6'],
    ])
    expect(groups[1].scenes[0]).toBe(canvases[1])
    expect(new Set(groups.map(g => g.key)).size).toBe(groups.length)
    expect(groupCanvasEpisodes([...canvases].reverse()).map(g => g.key)).toEqual(groups.map(g => g.key).reverse())
  })

  it.each([
    ['1-1', 1, 1], ['０１－０２', 1, 2], ['第1集第2场', 1, 2], ['第一集 · 第十二场', 1, 12],
    ['第一集', 1, null], ['EP. 03', 3, null], ['Episode 4 Scene 09', 4, 9], ['第十集 · 引子', 10, null],
    ['5-02A', 5, null], ['02-4 · 酒店大堂', 2, 4], ['10000-99999', 10000, 99999], ['第1集 | 第2场', 1, 2],
  ] as const)('识别明确的集号与场号 %s', (name, episode, scene) => {
    expect(canvasEpisodeNumber({ name })).toBe(episode)
    expect(canvasSceneNumber({ name })).toBe(scene)
  })

  it.each(['宴会厅 1-2', '24小时便利店', '第一场', '01', '2026-12-20', '1-2秒', '1-2s', '1.5',
    '第2集 1-1', '第1集、第二集', '1-2集素材', '1-2版', '1-2月'])(
    '保留未指定集号或存在歧义的名称 %s', name => {
      expect(canvasEpisodeNumber({ name })).toBeNull()
      expect(canvasSceneNumber({ name })).toBeNull()
    },
  )

  it('按最新列表续号，包含智能体新增的整集、独立场次和插入场次', () => {
    const canvases = entries('01-03', '1-1', '序章', '第四集')
    const [first, other, fourth] = groupCanvasEpisodes(canvases)
    expect(nextCanvasSceneName([], null)).toBe('1-1')
    expect(nextCanvasSceneName(canvases, null)).toBe('5-1')
    expect(nextCanvasSceneName(canvases, first)).toBe('1-4')
    expect(nextCanvasSceneName(canvases, other)).toBe('')
    expect(nextCanvasSceneName(canvases, fourth)).toBe('4-1')
    expect(nextCanvasSceneName([...canvases, ...entries('1-5A')], first)).toBe('1-6')
  })

  it('多集多场不截断，不生成不存在的场次', () => {
    const names = Array.from({ length: 50 }, (_, i) => '1-' + (i + 1))
    const canvases = entries(...names, ...Array.from({ length: 49 }, (_, i) => '第' + (i + 2) + '集'))
    const groups = groupCanvasEpisodes(canvases)
    expect(groups).toHaveLength(50)
    expect(groups[0].scenes.map(s => s.name)).toEqual(names)
    expect(groups[49].scenes.map(s => s.name)).toEqual(['第50集'])
    expect(nextCanvasSceneName(canvases, groups[0])).toBe('1-51')
    expect(nextCanvasSceneName(canvases, null)).toBe('51-1')
  })

  it('中英文集名保持简洁', () => {
    expect([1, 2, 10, 11, 50].map(n => canvasEpisodeLabel(n, 'zh-CN'))).toEqual(['第一集', '第二集', '第十集', '第11集', '第50集'])
    expect(canvasEpisodeLabel(1, 'zh')).toBe('第一集')
    expect(canvasEpisodeLabel(1, 'en')).toBe('Ep. 1')
  })
})

describe('手动创建场次', () => {
  afterEach(releaseProjectCanvases)
  it('场号与摘要分开保存，新建时可见，项目重开后保持一致', () => {
    const payload = createDefaultWorkbenchProjectPayload()
    useGenerationCanvasStore.getState().restoreSnapshot(hydrateProjectCanvases('test', payload))
    const created = createProjectCanvas('1-2', '  宴会厅  ')
    expect(sceneCanvasTitle(created)).toBe('1-2 · 宴会厅')
    expect(useProjectCanvasStore.getState().activeCanvasId).toBe(created.id)
    expect(createProjectCanvas('1-3', '  ')).not.toHaveProperty('sceneSummary')
    const saved = normalizePayload({ ...payload, ...serializeProjectCanvases() })
    releaseProjectCanvases()
    hydrateProjectCanvases('test', saved)
    expect(useProjectCanvasStore.getState().canvases.find(c => c.id === created.id)).toMatchObject({
      name: '1-2', sceneSummary: '宴会厅',
    })
  })
})

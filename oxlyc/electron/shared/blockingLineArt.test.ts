import { expect, it } from 'vitest'
import { blockingCastMarkerNote, blockingContinuityGuidance, blockingLineArtPrompt, blockingLineArtStyle, isBlockingDiagram } from './blockingLineArt'
import { canvasOperatingGuidance } from './canvasOperatingGuidance'
import { blockingGuidance } from './sceneBlockingTool'
import { canvasShotBlockingDrawingGuidance, shotBlockingPreparationGuidance, shotBlockingScopeGuidance } from './shotBlockingPreparationGuidance'
import { dramaAnalysisGuidance } from './dramaAnalysisTool'
import { sceneCanvasTool } from './sceneCanvasTool'
import { nativeCanvasTaskGuidance } from '../ai/nativeCanvas/taskGuidance'
import { botShotTool } from '../bots/shotBlockingTool'

it('adds stable distinct symbols to the near-magenta characters while keeping the orange player unmarked', () => {
  const roster = ['VICTOR', 'LUCAS', 'DANIEL', 'OPPONENT'].map(name => ({ id: name.toLowerCase(), name }))
  const colors = { victor: 'hsl(340, 70%, 46%)', lucas: 'hsl(32, 70%, 46%)',
    daniel: 'hsl(330, 70%, 59%)', opponent: 'hsl(345, 70%, 34%)' }
  const notes = (frame: typeof roster) => blockingCastMarkerNote(roster, frame, colors)
  const all = notes(roster)
  expect(all).toContain('DANIEL用圆圈')
  expect(all).toContain('OPPONENT用三角形')
  expect(all).toContain('VICTOR用方框')
  expect(all).not.toMatch(/LUCAS|hsl\(/u)
  expect(blockingCastMarkerNote([...roster].reverse(), [roster[0]], colors)).toContain('VICTOR用方框')
  expect(notes([roster[1]])).toBe('')
  expect(blockingCastMarkerNote([roster[0], roster[1]], [roster[0], roster[1]], colors)).toBe('')
})

it('upgrades an old drawing draft to white, high contrast line work without duplicating the style', () => {
  const old = blockingLineArtStyle.split('纯白背景，人物轮廓')[0]
  const once = blockingLineArtPrompt('球员在场边。\n' + old)
  expect(once).toBe('球员在场边。\n' + blockingLineArtStyle)
  expect(once).toContain('无光晕')
  expect(blockingLineArtPrompt(once)).toBe(once)
})

it('recognizes per-video diagrams by the matching shot key, retaining the scene A/B path', () => {
  const perVideo = { blockingForVideoNodeId: 'v', sceneDraftKey: 'shot-blocking:v' }
  expect(isBlockingDiagram(perVideo)).toBe(true)
  expect(isBlockingDiagram({ ...perVideo, sceneDraftKey: 'shot-blocking:other' })).toBe(false)
  expect(isBlockingDiagram({ ...perVideo, classificationMirrorOf: 'original' })).toBe(false)
  expect(isBlockingDiagram({ sceneBlockingSceneId: '01A', sceneBlockingSlot: 'A' })).toBe(true)
  expect(isBlockingDiagram({ stagingComposition: true })).toBe(false)
})

it('delivers the same continuity and video legend rules through the canvas and the blocking tool', () => {
  for (const guidance of [canvasShotBlockingDrawingGuidance, blockingGuidance]) {
    expect(guidance).toContain(blockingContinuityGuidance)
    expect(guidance).toContain('从上一镜收尾接起')
    expect(guidance).toContain('新地点或跳时')
    expect(guidance).toContain('图例仅供位置参考')
  }
})

it('directs an authorized sequence through the canonical catalog, edit, reuse and native video references',()=>{
  for (const rule of ['oxlyc_list_models','baseBlockingFromVideoNodeId','reuseBlockingFromVideoNodeId','重放下游 place',
    'shotBlockingEndpoints','普通参考连线','原回执'])
    expect(canvasShotBlockingDrawingGuidance).toContain(rule)
})

it('keeps the diagram production steps out of ordinary canvas and project instructions', () => {
  for (const ordinary of [nativeCanvasTaskGuidance, dramaAnalysisGuidance]) {
    expect(ordinary).toContain(shotBlockingScopeGuidance)
    expect(ordinary).not.toContain(shotBlockingPreparationGuidance)
    expect(ordinary).not.toContain(blockingContinuityGuidance)
  }
  expect(canvasOperatingGuidance).not.toContain('baseBlockingFromVideoNodeId')
})

it('uses the configured choices in every native canvas, Hermes and project BOT model-selection path',()=>{
  for (const guidance of [canvasShotBlockingDrawingGuidance,botShotTool.description]){
    expect(guidance).toContain(shotBlockingPreparationGuidance)
    expect(guidance).toMatch(/即使仅一个也等选定|只有一项也等用户选择/u)
    for (const term of ['shotBlockingModelPreferences','selected','unavailable','vendor/modelKey',
      'text_to_image','image_edit','原位直接复用同一文件，免选模型','前一镜已选的真实成图作唯一底图',
      '只问怎么选','只问有哪些模型','发选择卡并等回复','已确认的阶段无需再问','姓名与固定线色','原生 @ 图片',
      '传 roleIds 取 penColors','绘图词和逐镜 cue','交付或复用后核对本镜视频','人物（线色）、位置和朝向'])
      expect(guidance).toContain(term)
    expect(guidance).not.toMatch(/Sunburst|Nano Banana|gemini-3\.0|推荐组合|默认 sixhome/iu)
  }
  for (const tool of [sceneCanvasTool,botShotTool]) {
    expect(tool.description).toContain('newBlockingSpace')
    expect(tool.description).toContain('复用')
  }
  for (const guidance of [canvasShotBlockingDrawingGuidance,botShotTool.description]) {
    expect(guidance).toContain('shotBlockingChoices.initial')
    expect(guidance).toContain('shotBlockingChoices.edit')
  }
  expect(canvasShotBlockingDrawingGuidance).toContain('视频尚未生成、正在生成或已经生成均可照常建图、出图和复用')
  expect(canvasShotBlockingDrawingGuidance).toMatch(/oxlyc_ask_user.*shotModelPicker.*完整可点击目录.*includeVendors.*excludeVendors/u)
  expect(botShotTool.description).toContain('BOT 原生 clarify')
  expect(botShotTool.description.length).toBeLessThanOrEqual(1024)
})

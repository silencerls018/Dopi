import { beforeEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { videoTemplatePackage, videoTemplatePrompt } from '../../../electron/kanban/videoPromptTemplateFixtures'
import { videoTemplateV2Prompt } from '../../../electron/kanban/videoPromptTemplateV2Fixtures'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { deliverDirectorPromptToCanvas, parseFinalVideoPromptsPayload, parseAcceptedProgramFinalPayload } from './directorPromptCanvasDelivery'

describe('video template canvas delivery', () => {
  beforeEach(() => {
    useGenerationCanvasStore.setState({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
    useWorkbenchStore.setState({ workspaceMode: 'creation', activeCategoryId: 'shots' })
  })

  it.each([['saved', videoTemplatePrompt], ['new', videoTemplateV2Prompt]] as const)('delivers the %s directory verbatim and binds variable named assets', (_, makePrompt) => {
    for (const [assetId, referenceTag, assetType] of [['scene', '@雨夜街道', 'scene'], ['actor', '@林夏', 'character']]) {
      useGenerationCanvasStore.getState().addNode({ kind: 'image', title: referenceTag.slice(1), prompt: '资产图', select: false,
        meta: { assetId, referenceTag, assetType } })
    }
    const prompt = makePrompt()
    const payload = parseFinalVideoPromptsPayload(JSON.stringify(videoTemplatePackage(prompt)))
    expect(payload).not.toBeNull()
    const result = deliverDirectorPromptToCanvas(payload!, { deliveryKey: 'template-test', reveal: false })
    expect(result.connectedEdges).toBe(2)
    const node = useGenerationCanvasStore.getState().nodes.find(node => node.kind === 'video')!
    expect(node.prompt).toBe(prompt)
    expect(node.meta?.directorReferenceTags).toEqual(['@雨夜街道', '@林夏'])
    expect(node.prompt).toContain('4s–10s（6秒）')
    expect(node.prompt).not.toContain('## 模块')
    expect(node.prompt?.split('@首帧图片')).toHaveLength(makePrompt === videoTemplatePrompt ? 2 : 1)
  })

  it('cannot bypass the sole current template just because a program task is done', () => {
    const old = videoTemplatePackage('### 剧情概述/Logline\n旧版正文')
    expect(parseAcceptedProgramFinalPayload(JSON.stringify(old))).toBeNull()
    expect(parseAcceptedProgramFinalPayload(JSON.stringify({ ...videoTemplatePackage(), schema: 'final-video-prompts/v2' }))).toBeNull()
  })

  it('allows concise text descriptions without inventing asset references', () => {
    const prompt = videoTemplatePrompt().replace('- @雨夜街道：雨夜石板街道，窄巷通向路灯下的街口。', '- scene（文字设定）：石板街口。')
      .replace('- @林夏：林夏穿着深色雨衣，湿发贴在脸侧，站在街口。', '- character（文字设定）：雨衣女子。')
    const payload = parseAcceptedProgramFinalPayload(JSON.stringify(videoTemplatePackage(prompt)))
    expect(payload).not.toBeNull()
    deliverDirectorPromptToCanvas(payload!, { deliveryKey: 'text-only', reveal: false })
    const node = useGenerationCanvasStore.getState().nodes.find(node => node.kind === 'video')!
    expect(node.prompt).toBe(prompt)
    expect(node.meta?.directorReferenceTags).toEqual([])
  })

  it.skipIf(!process.env.OXLYC_HERMES_PYTHON)('delivers the real program runner three-shot 21-second output as one editable video node', () => {
    const script = ['import sys,json', 'sys.path.insert(0,sys.argv[1])',
      'from test_current_template import sequence_fixture', 'from test_program_timing import ProgramTimingTest',
      'v=sequence_fixture()', 'for r in v["brief"]["prompt_template"]["contexts"][0]["references"]: r["tag"]=""',
      'result=ProgramTimingTest().run_fixture(v,new_template=True)', 'json.dump(result,sys.stdout,ensure_ascii=False)'].join('\n')
    const run = spawnSync(process.env.OXLYC_HERMES_PYTHON!, ['-c', script, path.resolve('resources/hermes-plugins/oxlyc-project-board')],
      { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
    expect(run.status, run.stderr).toBe(0)
    const raw = run.stdout
    const payload = parseAcceptedProgramFinalPayload(raw)!
    expect(payload).not.toBeNull()
    const prompt = payload.variants['30s'][0].prompt
    deliverDirectorPromptToCanvas(payload, { deliveryKey: 'native-21s', reveal: false })
    const videos = useGenerationCanvasStore.getState().nodes.filter(node => node.kind === 'video')
    expect(videos).toHaveLength(1)
    expect(videos[0].prompt).toBe(prompt)
    expect(videos[0].meta?.duration).toBe(21)
    expect(videos[0].meta?.directorPromptShotIds).toEqual(['cut_01', 'cut_02', 'cut_03'])
    expect(videos[0].prompt).toContain('从侧脸转焦至右手')
  })
})

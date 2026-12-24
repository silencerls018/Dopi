import { describe, expect, it } from 'vitest'
import type { WorkbenchAiMessage } from '../../../ai/workbenchAiTypes'
import type { CanvasChatQuestion } from '../../../../../electron/shared/canvasChat'
import { petCueLabel, petQuestions, petWorkCue, petWorkPhase } from './petWork'

const reply: WorkbenchAiMessage = { id: 'reply', role: 'assistant', status: 'pending', content: '' }
function ask(changes: Partial<CanvasChatQuestion> = {}): WorkbenchAiMessage {
  return { ...reply, status: 'done', canvasActivity: [{
    kind: 'question', toolName: 'oxlyc_ask_user', label: '提问', status: 'done', id: 'activity',
    question: { id: 'question', prompt: '请选择', options: [
      { id: 'a', label: '暖色', value: '暖色' }, { id: 'b', label: '冷色', value: '冷色' },
    ], ...changes },
  }] }
}

describe('canvas pet task cues', () => {
  const running = (toolName: string) => ({ id: toolName, toolName, label: '运行中', status: 'running' as const })

  it.each([
    ['oxlyc_read_canvas', 'reading', 'canvas'], ['oxlyc_list_models', 'reading', 'models'],
    ['oxlyc_video_asset_catalog', 'reading', 'assets'], ['oxlyc_read_chat_attachment', 'reading', 'attachment'],
    ['oxlyc_load_canvas_skill', 'reading', 'skill'], ['oxlyc_find_canvas_nodes', 'reading', 'find'],
    ['oxlyc_canvas_directory', 'reading', 'directory'], ['oxlyc_generate', 'creating', 'generate'],
    ['oxlyc_create_image_node', 'creating', 'imageNode'], ['oxlyc_create_video_node', 'creating', 'videoNode'],
    ['oxlyc_scene_blocking', 'creating', 'blocking'], ['oxlyc_asset_prompt_rewrite', 'creating', 'prompt'],
    ['oxlyc_organize_canvas', 'working', 'layout'], ['oxlyc_connect_nodes', 'working', 'connect'],
    ['oxlyc_create_asset_groups', 'working', 'group'], ['oxlyc_add_nodes', 'working', 'nodes'],
    ['oxlyc_edit_canvas', 'working', 'edit'], ['oxlyc_delete_nodes', 'working', 'remove'],
    ['oxlyc_canvas_control', 'working', 'control'], ['oxlyc_scene_canvas', 'working', 'scenes'],
    ['oxlyc_drama_analysis', 'reading', 'script'], ['propose_storyboard_plan', 'creating', 'storyboard'],
    ['create_camera_move', 'creating', 'camera'], ['oxlyc_resolve_canvas_request', 'reading', 'check'],
    ['oxlyc_install_canvas_skill', 'working', 'install'], ['oxlyc_count_prompt_characters', 'reading', 'count'],
  ] as const)('uses the live %s receipt and short localized labels', (tool, phase, cue) => {
    const message = { ...reply, canvasActivity: [running(tool)] }
    expect(petWorkPhase(message, true, false)).toBe(phase)
    expect(petWorkCue(message, true, false)).toBe(cue)
    expect(petCueLabel(cue, false)).toMatch(/^[\u4e00-\u9fff]{2,6}$/u)
    expect(petCueLabel(cue, true)).toMatch(/^[a-z ]+$/i)
  })

  it('follows a new operation within one phase, then restores the still-running one', () => {
    const search = running('oxlyc_find_canvas_nodes')
    const model = running('oxlyc_list_models')
    const message = { ...reply, canvasActivity: [search, model] }
    expect(petWorkCue(message, true, false)).toBe('models')
    expect(petWorkCue({ ...message, canvasActivity: [search, { ...model, status: 'done' },
      { ...running('oxlyc_generate'), kind: 'notice' }] }, true, false)).toBe('find')
    expect(petWorkCue(message, true, true)).toBeUndefined()
    expect(petWorkCue(message, false, false)).toBeUndefined()
    expect(petWorkCue({ ...message, status: 'cancelled' }, true, false)).toBeUndefined()
    expect(petWorkCue({ ...message, status: 'done' }, true, false)).toBeUndefined()
  })

  it('never treats text, unknown tools or stale receipts as an active specific task', () => {
    const generating = { ...running('oxlyc_generate'), label: '生成视频' }
    const message = { ...reply, content: '正在生成图片', canvasActivity: [generating] }
    expect(petWorkCue(message, true, false)).toBe('generate')
    expect(petWorkCue({ ...message, canvasActivity: [{ ...generating, status: 'done' }] }, true, false)).toBeUndefined()
    const unknown = { ...message, canvasActivity: [generating, running('unrecognized')] }
    expect(petWorkCue(unknown, true, false)).toBeUndefined()
    expect(petWorkPhase(unknown, true, false)).toBe('working')
  })

  it('uses real receipts even when text is streaming and ignores finished tools', () => {
    expect(petWorkPhase(reply, true, false)).toBe('thinking')
    const writing = { ...reply, content: '我在生成图片' }
    expect(petWorkPhase(writing, true, false)).toBe('writing')
    const tool = { id: 'read', toolName: 'oxlyc_read_canvas', label: '读取', status: 'running' as const }
    expect(petWorkPhase({ ...writing, canvasActivity: [tool] }, true, false)).toBe('reading')
    expect(petWorkPhase({ ...writing, canvasActivity: [{ ...tool, status: 'done' }] }, true, false)).toBe('writing')
    expect(petWorkPhase({ ...writing, canvasActivity: [{ ...tool, toolName: 'oxlyc_generate' }] }, true, false)).toBe('creating')
    expect(petWorkPhase({ ...writing, canvasActivity: [{ ...tool, toolName: 'oxlyc_organize_canvas' }] }, true, false)).toBe('working')
    expect(petWorkPhase(ask(), true, true)).toBe('waiting')
  })

  it('distinguishes cancellation, incomplete output and delivery', () => {
    expect(petWorkPhase({ ...reply, status: 'cancelled' }, false, false)).toBe('idle')
    expect(petWorkPhase({ ...reply, status: 'error' }, false, false)).toBe('error')
    expect(petWorkPhase({ ...reply, status: 'done', truncated: true }, false, false)).toBe('error')
    expect(petWorkPhase({ ...reply, status: 'done' }, false, false)).toBe('done')
  })

  it('keeps only open questions for this turn and canvas, leaving the model picker separate', () => {
    const current = ask({ originCanvasId: 'garden' })
    const prompts = petQuestions([
      ask(), { ...reply, role: 'user' }, ask({ answer: 'a' }), ask({ originCanvasId: 'elsewhere' }),
      ask({ directionCanvasId: 'other' }), ask({ shotModelPicker: { phase: 'initial' } }),
      { ...ask(), status: 'cancelled' }, { ...ask(), status: 'error' }, current,
    ], 1, 'garden')
    expect(prompts).toEqual([{ message: current, question: current.canvasActivity![0].question }])
  })

  it('does not replay a shared question without an origin on an unrelated canvas', () => {
    const legacy = ask()
    expect(petQuestions([legacy], -1, 'garden')).toEqual([])
    expect(petQuestions([legacy], -1, 'garden', true)).toHaveLength(1)
    expect(petQuestions([ask({ originCanvasId: 'other' })], -1, 'garden', true)).toEqual([])
    const request = { ...reply, role: 'user' as const, canvasRequest: { canvasId: 'garden' } }
    expect(petQuestions([request, legacy], 0, 'garden')).toHaveLength(1)
    expect(petQuestions([request, legacy], 0, 'station', true)).toEqual([])
  })

  it('keeps a four-way decision across trailing messages until the user replies, even in free text', () => {
    const options = ['雨', '舞', '跑', '合影'].map(label => ({ id: label, label, value: label }))
    const current = ask({ originCanvasId: 'garden', options })
    const history: WorkbenchAiMessage[] = [current, { ...reply, id: 'after', status: 'done', content: '补充说明' }]
    expect(petQuestions(history, -1, 'garden')[0]?.question.options).toEqual(options)
    history.push({ id: 'free', role: 'user', content: '全都要' })
    expect(petQuestions(history, 2, 'garden')).toEqual([])
  })
})

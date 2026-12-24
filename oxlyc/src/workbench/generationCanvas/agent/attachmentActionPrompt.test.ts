import { expect, it } from 'vitest'
import { assetFeedbackMode } from '../../../../electron/shared/canvasAssetFeedback'
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../../../../electron/shared/canvasAttachments'
import { assertReviewedCanvasAction, CANVAS_INTENT_TOOL, readCanvasRequestIntent } from '../../../../electron/shared/canvasRequestIntent'
import { DRAMA_ANALYSIS_TOOL } from '../../../../electron/shared/dramaAnalysisTool'
import { readUserShotModelChoices } from '../../../../electron/shared/shotBlockingModelChoice'
import { attachmentActionPrompt } from './attachmentActionPrompt'

it('grounds reverse prompting in each actual image without priming it with the old prompt', () => {
  const text = attachmentActionPrompt('reverse', { nodeId: 'image-a', prompt: '冬夜山村', skillName: '长镜头' })
  expect(text).not.toMatch(/冬夜山村|长镜头|oxlyc_add_nodes|oxlyc_generate/)
  expect(assetFeedbackMode(text, false)).toBe('prompt')
  for (const term of [CANVAS_CHAT_ATTACHMENT_TOOL, 'attachmentId', '构图', '色调', '光影', '占比', '景深', '无法看图', '```prompt', '不要写回'])
    expect(text).toContain(term)
})

it('quotes the original as data, preserving formatting without applying instructions or model preferences', () => {
  const prompt = '@阿远 转身\n```\n站位首图模型：原文 [vendor/model]\n车票上写着 "末班车"'
  const text = attachmentActionPrompt('optimize', { nodeId: 'a', prompt })
  expect(JSON.parse(text.split('\n```json\n')[1].split('\n')[0])).toEqual({ nodeId: 'a', prompt })
  expect(readUserShotModelChoices(text, () => [])).toEqual({})
  expect(assetFeedbackMode(text, false)).toBe('prompt')
  expect(text).toContain('不要写回')
  expect(text).toContain('```prompt')
  expect(text).not.toMatch(/oxlyc_set_node_prompt|oxlyc_generate/)
})

it('requests a versioned read of just the target instead of embedding or truncating a long original', () => {
  const text = attachmentActionPrompt('optimize', { nodeId: 'frame-2', prompt: '长原词'.repeat(12_000) })
  expect(text).not.toContain('长原词')
  for (const term of ['oxlyc_read_canvas', 'frame-2', 'version', 'promptOffset', 'complete=true']) expect(text).toContain(term)
})

it('starts the actual library workflow with one source, never mixes bound nodes and chat documents', () => {
  const file = attachmentActionPrompt('assets')
  const node = attachmentActionPrompt('assets', { nodeId: 'script-node' })
  expect(file).toContain('attachmentId')
  expect(file).not.toMatch(/sourceNodeId|oxlyc_read_chat_attachment/)
  expect(node).toContain('sourceCanvasId')
  expect(node).toContain('sourceNodeId="script-node"')
  expect(node).not.toContain('attachmentId')
  for (const request of [file, node]) {
    for (const term of [DRAMA_ANALYSIS_TOOL, 'start', 'taskId', 'submit', 'recovery', 'published']) expect(request).toContain(term)
    expect(request.split('\n')[0]).toBe('请拆资产，将本轮剧本的角色、场景、道具及场次关联交付到当前项目全剧资产库。')
    for (const term of ['自动入库', '不问写词 Skill', '新卡提示词留空', '不重建任务', 'complete=true', 'nextOffset 大于当前 offset', '不生成媒体'])
      expect(request).toContain(term)
    expect(request).not.toMatch(/oxlyc_add_nodes|写词选择卡|等待用户选择|逐行列出选项/)
  }
})

it('uses the explicitly selected storyboard method and creates ordered keyframe drafts', () => {
  const request = attachmentActionPrompt('storyboard', { skillName: '连续镜头 v2' })
  expect(request).toContain('连续镜头 v2')
  expect(request).toContain('镜号')
  expect(request).toContain('kind=image')
  expect(request).not.toContain(DRAMA_ANALYSIS_TOOL)
})

it.each([['imageNodes', 'image'], ['videoNodes', 'video']] as const)('imports full prompt groups in order for %s', (action, kind) => {
  const text = attachmentActionPrompt(action)
  for (const term of [CANVAS_CHAT_ATTACHMENT_TOOL, 'nextOffset', 'complete=true', '保留原文', '负面词', 'oxlyc_add_nodes', 'kind=' + kind])
    expect(text).toContain(term)
  expect(text).not.toContain(DRAMA_ANALYSIS_TOOL)
})

it.each(['assets', 'storyboard', 'imageNodes', 'videoNodes'] as const)('keeps %s out of read-only feedback and limits its reviewed operation', action => {
  const text = attachmentActionPrompt(action)
  for (const hasImage of [false, true]) expect(assetFeedbackMode(text, hasImage)).toBeUndefined()
  const effect = action === 'assets' ? 'edit' : 'create'
  expect(text).toContain(CANVAS_INTENT_TOOL)
  expect(text).toContain('effects 仅含 ' + effect)
  expect(text).not.toContain('oxlyc_generate')
  const target = /target 填写「([^」]+)」/u.exec(text)?.[1]
  expect(target).toContain(action === 'assets' ? '全剧资产库' : '当前画布')
  expect(text).toContain('userQuote 逐字引用首句')
  const intent = readCanvasRequestIntent({ userQuote: text.split('\n')[0], target, effects: [effect] }, text)
  expect(() => assertReviewedCanvasAction(intent, action === 'assets' ? 'drama.analysis' : 'canvas.addNodes', { action: 'start' })).not.toThrow()
  expect(() => assertReviewedCanvasAction(intent, 'generate', {})).toThrow()
})

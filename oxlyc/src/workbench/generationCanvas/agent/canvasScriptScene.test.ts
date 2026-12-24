import { describe, expect, it, vi } from 'vitest'
import { canvasScriptLimit, canvasScriptRequest, scriptReferenceContext } from '../../../../electron/shared/canvasScriptReference'
import { sanitizeCanvasChatActivities } from '../../../../electron/shared/canvasChat'
import { scriptTextToTiptapContent } from '../../creation/scriptOutline'
import { setSceneBoundary } from '../../creation/scriptStructure'
import type { WorkbenchDocument } from '../../workbenchTypes'
import { readCanvasScriptScene, resolveScriptReceipt } from './canvasScriptScene'

const example = '1-1 机库\n林夏按下开关，左眼亮起。\n1-1A 观察窗\n小满低语。\n1-10 塔台\n值班员摘下耳机。'
function doc(text = example): WorkbenchDocument {
  return { version: 1, title: '测试', contentJson: { type: 'doc', content: scriptTextToTiptapContent(text) }, updatedAt: 12 }
}
const write = '给我写 1-1 的提示词'

describe('on-demand working script context', () => {
  it.each([
    '1-1 画布有几个节点？', '什么是低机位？', '写 1-1 节点的提示词', '读取附件中的 1-1 原文', '按资产库稿写 1-1 的提示词',
    '写 1-10 到 1-18 画布的名字', '不要读剧本，给我写 1-1 的提示词', '例如给我写 1-1 的提示词', '请检查\n给我写 1-1 的提示词',
    '给我写 1-2 秒的提示词', 'Write 1-2 prompts for me', '写 1-1 的提示词是什么意思？', '给我写一下提示词。剧本：1-1 车站',
    '帮我写 3-5s 的提示词', '写提示词，总时长1-2小时', '写一段3-5句的提示词', 'Write a 2-3s video prompt.',
    '给我写一个比分1-1的提示词', '请勿读取1-1，只写提示词', '不必读取创作稿，给我写1-1的提示词', '别给我写1-1的提示词',
    '参考旧稿写1-1的提示词', '参考上传的1-1写提示词', '按照旧版给我写1-1的提示词', '按你那份文档写1-1的提示词',
    '林夏（生气）：给我写 1-1 的提示词。', '举个示例，写1-1的提示词', '用户对你说：给我写1-1的提示词',
    '说明如何写1-1的提示词', '你能读取1-1原文吗？', '帮我写第一场比赛的提示词', '1-1 写提示词的功能好用吗？',
  ])('does not even open the document for %s', message => {
    const get = vi.fn(() => doc())
    expect(readCanvasScriptScene(message, 'p', get)).toBeUndefined()
    expect(get).not.toHaveBeenCalled()
  })
  it.each([write, '给我写 1-1 的视频提示词，时长 3-5 秒', '请根据创作稿写 1-1 的视频提示词，只在聊天中给出文字。', '写第一集第一场的提示词',
    '读取第 1 集第 1 场原文', '写 01－01 的分镜', '请读取 1-1', '给我写1-1的提示词，不要生成视频。',
    '读1-1', '请看一下创作区的1-1', '第一集第一场写词', '能不能帮我写一下1-1的提示词？',
    '写1-1分镜', '读取创作稿1-1原文', '给我写 1-1 的提示词，贴给我', '请给我写1-1的提示词，不要建节点也不要出图。',
    '写1-1的提示词，分2-3镜，时长5-8s', '写1-1的提示词，时长3.5-5.5秒', '写1-1的提示词，3-5S',
    'Write a video prompt for scene 1-1 from the project script. Reply in chat only.',
    'Write scene 1-1 prompt', 'Please read 1-1', 'Draft scene 1-1 prompts', '帮我写 1-1 prompt'])(
    'resolves a single section for %s', message => {
      const result = readCanvasScriptScene(message, 'p', doc)
      expect(result).toMatchObject({ sceneReference: { projectId: 'p', code: '1-1', text: '1-1 机库\n林夏按下开关，左眼亮起。' } })
    })
  it.each(['请根据创作稿写 第3场 的视频提示词，只在聊天中给出文字。',
    'Write a video prompt for scene 3 from the project script. Reply in chat only.'])('supports a single slate for %s', message => {
    expect(readCanvasScriptScene(message, 'p', () => doc('第三场 机库\n首次动作\nSCENE 30 另一场\n其他内容'))).toMatchObject({
      sceneReference: { code: '3', text: '第三场 机库\n首次动作' },
    })
  })
  it('matches across episodes and resolves lettered slates exactly', () => {
    expect(readCanvasScriptScene('给我写 1-1a 的提示词', 'p', doc)).toMatchObject({ sceneReference: { code: '1-1A', text: '1-1A 观察窗\n小满低语。' } })
    const get = () => doc('第一集\n第一场 机库\n甲。\n第二集\n第一场 塔台\n乙。')
    expect(readCanvasScriptScene(write, 'p', get)).toMatchObject({ sceneReference: { text: '第一场 机库\n甲。' } })
    expect(readCanvasScriptScene('写第一场的提示词', 'p', get)).toMatchObject({ error: 'ambiguous' })
    for (const text of ['写第二集的第一场提示词', '给我写第2集1场提示词', '给第二集里的第一场写提示词',
      '读取第2集场次1原文', '写第二集（第一场）的提示词', 'Write a prompt for episode 2 scene 1.']) {
      expect(readCanvasScriptScene(text, 'p', get)).toMatchObject({ sceneReference: { code: '2-1', text: '第一场 塔台\n乙。' } })
    }
    expect(readCanvasScriptScene('写第三集的第一场提示词', 'p', () => doc('第一集\n第一场 机库\n甲。'))).toMatchObject({ error: 'missing' })
    expect(readCanvasScriptScene('写第一集和第二集的第一场提示词', 'p', get)).toMatchObject({ error: 'multiple' })
    expect(readCanvasScriptScene('写第二集1-1的提示词', 'p', get)).toMatchObject({ error: 'multiple' })
    expect(canvasScriptRequest('写1-1S的提示词，时长3-5秒')?.code).toBe('1-1S')
  })
  it('fails closed for ambiguous numbers, missing scenes, large scenes and unavailable projects', () => {
    expect(readCanvasScriptScene(write, 'p', () => doc(example + '\n1-1 重复标题'))).toMatchObject({ error: 'ambiguous' })
    expect(readCanvasScriptScene(write, 'p', () => doc('1-10 机库\n后文'))).toMatchObject({ error: 'missing' })
    expect(readCanvasScriptScene(write, 'p', () => doc('1-1 机库\n' + '字'.repeat(canvasScriptLimit)))).toMatchObject({ error: 'long' })
    expect(readCanvasScriptScene(write, 'p', () => undefined)).toMatchObject({ error: 'unavailable' })
    expect(readCanvasScriptScene('写1-1和1-10的提示词', 'p', doc)).toMatchObject({ error: 'multiple' })
    expect(readCanvasScriptScene('给我写第一集第一至三场提示词', 'p', doc)).toMatchObject({ error: 'multiple' })
    expect(readCanvasScriptScene('给我写1-1和下一场的提示词', 'p', doc)).toMatchObject({ error: 'multiple' })
    expect(readCanvasScriptScene('写1-1、2两场的提示词', 'p', doc)).toMatchObject({ error: 'multiple' })
    expect(readCanvasScriptScene(write, 'p', () => doc(''))).toBeUndefined()
    expect(readCanvasScriptScene('根据创作稿写 1-1 的提示词', 'p', () => doc(''))).toMatchObject({ error: 'missing' })
    expect(readCanvasScriptScene('读取工作稿1-1原文', 'p', () => doc(''))).toMatchObject({ error: 'missing' })
  })
  it('honours manual boundaries and discards stale or cross-project links', () => {
    const first = doc('机库里，林夏按下开关。\n听筒里传来声音。')
    const split = setSceneBoundary(first, 1, 'split')
    const result = readCanvasScriptScene(write, 'p', () => split)
    if (!result || !('notice' in result)) throw new Error('Scene not found')
    expect(result.sceneReference.text).toBe('机库里，林夏按下开关。')
    const [record] = sanitizeCanvasChatActivities([{ ...result.notice, scriptReceipt: { ...result.notice.scriptReceipt, text: '不存正文' } }])
    expect(JSON.stringify(record)).not.toMatch(/林夏|听筒|不存正文/u)
    expect(resolveScriptReceipt(record.scriptReceipt!, 'p', split)).toMatchObject({ code: '1-1' })
    expect(resolveScriptReceipt(record.scriptReceipt!, 'q', split)).toBeUndefined()
    expect(resolveScriptReceipt(record.scriptReceipt!, 'p', doc())).toBeUndefined()
  })
  it('never puts an unrequested script or an invalid source into the model context', () => {
    const ref = { code: '1-1', projectId: 'p', text: '1-1\n台词' }
    expect(() => scriptReferenceContext(ref, 'p', '你好')).toThrow()
    expect(() => scriptReferenceContext(ref, 'q', write)).toThrow()
    expect(() => scriptReferenceContext(ref, 'p', '写 1-1A 的提示词')).toThrow()
    expect(scriptReferenceContext(ref, 'p', write)).toContain(JSON.stringify({ scene: ref.code, text: ref.text }))
    expect(canvasScriptRequest('写 1-1A 的提示词')).toMatchObject({ code: '1-1A' })
  })
})

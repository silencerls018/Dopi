import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyAssistantSceneRequest, newScene } from '../../project/assistantSceneCanvas'
import { createDefaultWorkbenchProjectPayload } from '../../project/projectRecordSchema'
import { releaseProjectCanvases, useProjectCanvasStore } from '../../project/projectCanvasStore'
import { restoreWorkbenchProjectPayload, setActiveWorkbenchProjectSaveTarget } from '../../project/workbenchProjectSession'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { planScriptCanvases, prepareScriptDelivery, scriptDeliveryReply } from './scriptSceneDelivery'
import { isScriptSubmission, scriptBoards, scriptCommand, scriptWork } from './scriptScenePlan'
import { canvasPromptTask } from './canvasPromptTask'

const story = '第一集\n第一场 车站 日 内\n△林岚在站台等车。\n第二场 车厢 日 内\n△林岚发现一封信。\n第三场 旅馆 夜 内\n△林岚打开行李箱。\n第二集\n第一场 客厅 日 内\n△林岚拨通电话。'
const command = '按以下剧本写视频提示词'
const input = { projectId: 'studio', canvasId: 'canvas-1-1', text: command + '\n' + story, documents: [], selected: [], cancelled: () => false }
const boardCodes = ['1-1', '1-2', '1-3', '2-1']
const boards = scriptBoards([{ text: story }], command, 'video')
const project = useProjectCanvasStore.getState

it('从原剧本判断场次，保留剧集编号和简短动作，不从对白读取命令', () => {
  expect(scriptCommand(input.text)).toBe(command)
  expect(isScriptSubmission('《如果还有明天》\n编剧：林冰\n' + story + '\n林岚：太丑了，换张图。', false)).toBe(true)
  expect(isScriptSubmission('帮我写视频提示词，不要生成视频', true)).toBe(true)
  expect(isScriptSubmission('不要动我的画布，只读剧本\n' + story, false)).toBe(false)
  expect(isScriptSubmission('修改这张图的提示词', true)).toBe(false)
  expect(scriptBoards([{ text: story }], '按 dopi-video-node-v3-6-6 写词', 'video')).toEqual(boards)
  expect(boards.map(b => b.code)).toEqual(boardCodes)
  expect(boards.map(b => b.summary)).toEqual(['林岚在站台等车', '林岚发现一封信', '林岚打开行李箱', '林岚拨通电话'])
  expect(scriptBoards([{ text: story }], '只处理第二集', 'video')).toEqual(boards.slice(-1))
  expect(scriptWork('只处理第二集')).toBe('video')
  expect(scriptBoards([{ text: '1-1 车站\n她上车。\n1-2 旅馆\n她推门。' }], '', 'video').map(b => b.code)).toEqual(['1-1', '1-2'])
  expect(scriptBoards([{ text: story }], '写第1-2集，每镜3-5秒', 'video')).toEqual(boards)
  expect(scriptWork('只处理第1-2集')).toBe('video')
  expect(scriptBoards([{ text: story + '\n第三集\n第三场 花园\n△她跑开。' }], '只做第二、三集', 'video').map(b => b.code)).toEqual(['2-1', '3-3'])
  expect(scriptBoards([{ text: '△她跑开。', fileName: '第七集剧本.txt' }], '', 'video')).toEqual([{ code: '7-1', summary: '她跑开' }])
  expect(() => scriptBoards([{ text: story }], '只做第七集', 'video')).toThrow('没有找到指定')
  expect(scriptBoards([{ text: story }], '给1-2写视频提示词', 'video')).toEqual(boards.slice(1, 2))
  expect(scriptBoards([{ text: '第一场 屋顶\n△翻过围栏。', fileName: '剧本 第八集.docx' },
    { text: 'EP09\nSCENE 03 夜 外\n△女孩出发。' }], command, 'video').map(r => r.code)).toEqual(['8-1', '9-3'])
  expect(scriptBoards([{ text: '第十二集\n△女孩出发。' }], command, 'video')[0].code).toBe('12-1')
  expect(scriptBoards([{ text: '05-02 场记板\n女主：别建画布！\n△女孩低头。' }], command, 'video'))
    .toEqual([{ code: '5-2', summary: '女孩低头' }])
  expect(canvasPromptTask({ ...input, nodes: [], history: [], fresh: true }).feedback).toBeUndefined()
})

it.each([
  '按剧本给全剧每场写视频提示词，1-1 和 1-2 要更紧张。',
  '给全部场次写视频提示词，重点优化 01-01、01-02。',
  '按全集每场写视频提示词，第一集节奏要快一点。',
  '给每一场写视频提示词，比如 1-2 要有追逐感。',
  '给全剧写视频提示词，示例：1-1 要有追逐感。',
  '按剧本全部写视频提示词，尤其 1-1 和 1-2 要有冲击力。',
  '给全剧写视频提示词，1-1、1-2 特别处理，每镜 1-2 秒。',
  '按剧本写视频提示词，第一场和第二场需要优化，节奏更快。',
])('全剧中的重点和例子不缩小交付范围 %s', text => {
  const request = scriptCommand(text)
  expect(scriptWork(request)).toBe('video')
  expect(scriptBoards([{ text: story }], request, 'video')).toEqual(boards)
})

it.each([
  ['只给1-1、1-2写视频提示词', ['1-1', '1-2']],
  ['按全剧的风格，只给1-2写视频提示词，节奏更紧张', ['1-2']],
  ['第一集所有场次写视频提示词，1-1要更紧张', ['1-1', '1-2', '1-3']],
  ['给全剧写视频提示词，跳过1-2，重点优化1-1', ['1-1', '1-3', '2-1']],
  ['给全剧写视频提示词，第二集除外', ['1-1', '1-2', '1-3']],
  ['给全部场次写视频提示词，1-1和1-2先不写', ['1-3', '2-1']],
  ['全剧这次仅处理第二集，重点写2-1', ['2-1']],
  ['全剧只写1-1和1-2，重点优化1-1', ['1-1', '1-2']],
  ['我要给第二集每一场写视频提示词', ['2-1']],
  ['给第二集每一场写节奏紧张的视频提示词', ['2-1']],
  ['给第二集第一场写视频提示词', ['2-1']],
  ['不要改动已有节点，给第3场新建视频节点', ['1-3']],
  ['给1-2新建视频节点，做完告诉我怎么修改1-3', ['1-2']],
])('仍然遵守明确的场次与剧集范围 %s', (text, expected) => {
  expect(scriptBoards([{ text: story }], scriptCommand(text), 'video').map(b => b.code)).toEqual(expected)
})

it('附带咨询或保护原节点不取消新建，缺少集号且同场重名时不代选', () => {
  expect(scriptWork('按剧本新建视频节点，做完告诉我怎么修改')).toBe('video')
  expect(scriptWork('不要改动已有节点，给第3场新建视频节点')).toBe('video')
  expect(scriptWork('不要改动已有节点，也不要新建画布，只在聊天里写视频提示词')).toBeUndefined()
  expect(scriptWork('举例说明如何给全剧写视频提示词')).toBeUndefined()
  expect(scriptWork('给全剧写视频提示词，示例：1-1，要文字，不要新建画布')).toBeUndefined()
  expect(() => scriptBoards([{ text: story }], '给第1场新建视频节点', 'video')).toThrow('指定集号和场号')
})

it('只处理剧本，普通文件、时间轴、只读或指定交付要求不会改画布', () => {
  expect(scriptBoards([{text: '1.1 测试功能\n1.2 角色库'}], '查看这些附件', 'video')).toEqual([])
  expect(scriptBoards([{text: '0-3秒 推镜\n3-6秒 特写'}], command, 'video')).toEqual([])
  for (const text of ['不要创建画布，帮我写视频提示词', '只在聊天里回复', '每集一个子项目', '每集放到新的子项目，按每组的名称建视频节点',
    '读取旧稿.md中的1-1原文', '把提示词放到当前画布', '看看这份剧本合理吗？'])
    expect(scriptWork(text), text).toBeUndefined()
  expect(scriptWork('拆解剧本资产')).toBe('boards')
  expect(scriptWork('拆资产，直接加入全剧资产库，给我一份 MD 文件')).toBe('boards')
  expect(scriptWork('按场新建画布并导出为 MD 文件')).toBe('video')
  expect(scriptWork(scriptCommand('拆资产\nSC01 车站 夜 内\n甲：给我一份 MD 文件。'))).toBe('boards')
  for (const request of ['请查看这些附件。', '根据下面的剧本写一首诗', '总结这段剧本', '分析一下角色关系', '把下面的剧本写成文案', ''])
    expect(scriptWork(request), request).toBeUndefined()
  expect(scriptWork('', 'readScript')).toBe('video')
  expect(scriptWork('', 'videoNodes')).toBe('import')
  expect(scriptWork('', 'assets')).toBe('boards')
})

it('手工关联优先，旧名称和补零场号复用，不覆盖用户说明，拒绝冲突', () => {
  const old = { ...newScene('自建'), sceneSummary: '已校订' }
  const padded = newScene('01-02 · 车厢')
  const entries = [old, padded]
  const plan = planScriptCanvases(entries, boards, { '1-1': old.id })
  expect(plan.created).toBe(2)
  expect(plan.canvases[0]).toBe(old)
  expect(plan.canvases[1]).toMatchObject({ id: padded.id, name: padded.name, sceneSummary: '林岚发现一封信' })
  expect(planScriptCanvases(plan.canvases, boards, { '1-1': old.id }).canvases).toBe(plan.canvases)
  expect(() => planScriptCanvases([...entries, newScene('1-2')], boards)).toThrow('多个画布')
  expect(() => scriptBoards([{ text: story }, { text: '1-1 天台\n△下雨。' }], command, 'video')).toThrow('两段不同')
  expect(entries).toHaveLength(2)
})

describe('共享的助手交付流程', () => {
  beforeEach(() => {
    restoreWorkbenchProjectPayload(createDefaultWorkbenchProjectPayload(), input.projectId)
    setActiveWorkbenchProjectSaveTarget({ projectId: input.projectId, projectName: '剧本', canPersist: () => true, onSaved: vi.fn(),
      saveProject: async (id, payload, name) => ({ id, payload, name, version: 1, createdAt: 1, updatedAt: 1 }) })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    setActiveWorkbenchProjectSaveTarget(null)
    releaseProjectCanvases()
  })
  it.each(['', '请分析角色关系', '根据下面的剧本写一首诗', '总结这段剧本', '按剧本写一条视频提示词', '教我如何按场建画布'])('阅读或创作不会预先建场 %s', async text => {
    const original = project().canvases
    expect(await prepareScriptDelivery({ ...input, text: text + '\n' + story })).toBeUndefined()
    expect(project().canvases).toBe(original)
  })

  it.each([
    '把附件拆资产，只要 MD 文件，不要写入资产库或改动画布', '把附件拆资产，只要 MD 文件',
    '拆资产\n只要 MD 文件', '按场拆资产，保存为 Hunter.md', '从选中的画布节点拆资产，给我一份 MD 文件',
    '按剧本写视频提示词，只要 MD 文件', '从附件提取资产，只要 CSV，不要入库',
  ])('附件或粘贴的剧本仅交付文件时，不预建场次画布 %s', async text => {
    const original = project().canvases
    const file = { id: 'doc', kind: 'file' as const, url: 'oxlyc-local://asset/studio/script.txt', fileName: '剧本.txt', contentType: 'text/plain' }
    const read = vi.fn(async () => new Response(story))
    vi.stubGlobal('fetch', read)
    expect(await prepareScriptDelivery({ ...input, text, documents: [file] })).toBeUndefined()
    expect(read).not.toHaveBeenCalled()
    expect(await prepareScriptDelivery({ ...input, text: text + '\n' + story + '\n甲：按场创建画布。' })).toBeUndefined()
    expect(project().canvases).toBe(original)
  })

  it('先建画布，再分发不同正文，重发不覆盖既有内容，未交付的场如实提示', async () => {
    const plan = (await prepareScriptDelivery(input))!
    expect(plan.instruction).toContain('oxlyc_scene_canvas')
    expect(plan.message).toContain('新建 3 个')
    expect(project().canvases.map(c => c.name)).toEqual(boardCodes)
    expect(project().activeCanvasId).toBe(input.canvasId)
    expect(scriptDeliveryReply(input.projectId, plan, '')).toContain('还没有视频草稿')
    const submit = (code: string, prompt: string) => applyAssistantSceneRequest(input.projectId, input.canvasId,
      { action: 'place', scene: code, drafts: [{ key: 'script:' + code + ':1', title: code + ' 镜头一', prompt }] })
    for (const code of boardCodes) {
      submit(code, '[正文]\nEnglish 中文，\n@黎明')
      submit(code, '重试')
    }
    expect(useGenerationCanvasStore.getState().nodes[0].prompt).toBe('[正文]\nEnglish 中文，\n@黎明')
    expect(project().canvases[1].snapshot.nodes.map(n => n.prompt)).toEqual(['[正文]\nEnglish 中文，\n@黎明'])
    const again = (await prepareScriptDelivery(input))!
    expect(again.message).toContain('沿用 4 个')
    expect(scriptDeliveryReply(input.projectId, again, '')).toContain('现有 4 个视频草稿')
  })
  it('指定集数只建该集。中断后再交付，保留已改词的镜头，补齐缺失场次', async () => {
    const partial = { ...input, text: '只处理第一集\n' + story }
    const first = (await prepareScriptDelivery(partial))!
    expect(project().canvases.map(c => c.name)).toEqual(['1-1', '1-2', '1-3'])
    const submit = (scene: string) => applyAssistantSceneRequest(input.projectId, input.canvasId,
      { action: 'place', scene, drafts: [{ kind: 'video', key: 'script:' + scene + ':1', title: scene + ' · 镜头一', prompt: '助手初稿' }] })
    submit('1-1')
    const editor = useGenerationCanvasStore.getState()
    editor.updateNode(editor.nodes[0].id, { prompt: '用户手改稿' })
    expect(scriptDeliveryReply(input.projectId, first, '')).toContain('1-2、1-3 还没有视频草稿')
    const resumed = (await prepareScriptDelivery(partial))!
    for (const row of resumed.targets) submit(row.code)
    expect(scriptDeliveryReply(input.projectId, resumed, '')).toContain('现有 3 个视频草稿')
    expect(useGenerationCanvasStore.getState().nodes.map(n => n.prompt)).toEqual(['用户手改稿'])
    expect((await prepareScriptDelivery({ ...partial, action: 'storyboard' }))?.instruction).toContain('storyboard:场号')
  })
  it('上传单集文档与粘贴正文共用同一流程，错误项目、取消或其他文档不产生画布', async () => {
    const file = { id:'doc', kind:'file' as const, url:'oxlyc-local://asset/studio/ep5.txt', fileName:'第5集.txt', contentType:'text/plain' }
    const task = { ...input, text: '用我的 Skill 写视频提示词', documents: [file] }
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response(null, { status:404 })))
    for (let i=0; i<2; i++) await expect(prepareScriptDelivery(task)).rejects.toThrow('无法读取项目里的「第5集.txt」')
    expect(project().canvases).toHaveLength(1)
    vi.stubGlobal('fetch', vi.fn(async () => new Response('第一场 旅馆\n△林岚关上箱子。')))
    await expect(prepareScriptDelivery({ ...task, projectId: 'other' })).rejects.toThrow('当前项目')
    expect(await prepareScriptDelivery({ ...task, cancelled: () => true })).toBeUndefined()
    expect(project().canvases).toHaveLength(1)
    expect((await prepareScriptDelivery(task))?.targets[0]).toMatchObject({ code: '5-1', summary: '林岚关上箱子' })
    expect(project().canvases.map(c => c.name)).toEqual(['1-1', '5-1'])
  })
})

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { writeDramaDocument } from '../dramaAssets/libraryStore'
import { inspectSceneBlocking, mayHaveShotBoard, saveSceneBlocking } from './store'
import { inspectEditorScene, inspectScenesForShots, listPreparationSceneIds, prepareCanvasSceneBlocking, prepareSceneBlocking, previewLocalBlockingDraft } from './prepare'
import { SHOT_REFERENCE_BATCH_SIZE } from '../shared/sceneBlocking'
import { draftBlockingFrames, sceneBlockingPromptCast } from './prepareDraft'
import { blockingLineArtPrompt, blockingLineArtStyle } from '../shared/blockingLineArt'
import { blockingIdentityContext } from './draftCast'
import { registerChatScript } from './chatScripts'

vi.mock('electron', () => ({ app: { getAppPath: () => process.cwd() }, ipcMain: { handle() {} } }))

const project = 'example'
let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-blocking-prompt-'))
  fs.mkdirSync(path.join(root, '.oxlyc'))
  fs.writeFileSync(path.join(root, '.oxlyc/project.json'), JSON.stringify({ id: project, payload: {} }))
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

it('exposes the optional workflow on a read-only source lookup, including in a new project', async () => {
  const { runBlockingTool } = await import('./toolService')
  const before = fs.readdirSync(path.join(root, '.oxlyc'))
  const result = await runBlockingTool(root, project, { request: { action: 'sources' } })
  expect(result).toMatchObject({
    registered: [],
    guidance: { planning: expect.stringContaining('只要方案或绘图提示词时交付文字'), requestedCanvasDiagrams: expect.stringContaining('shotBlockingModelPreferences') },
  })
  expect(fs.readdirSync(path.join(root, '.oxlyc'))).toEqual(before)
})

const twoScenes = [
  'SCENE 01 · 冰场入口', '人物：丹尼尔、维克托、播音员（画外音）',
  '丹尼尔站在门口。维克托站在长椅旁。丹尼尔走到维克托面前。两人相对。',
  'SCENE 02 · 走廊', '丹尼尔站在门口。', '维克托：“我会走到台前。”', '镜头移到窗边。', '丹尼尔没有走到窗边。',
].join('\n')

it('only checks for the board file on unused projects and notices external creation and removal', async () => {
  const request = { projectId: project, canvases: [{ canvasId: 'ice' }, { canvasId: 'yard' }] }
  const read = vi.spyOn(fs, 'readFileSync')
  const stat = vi.spyOn(fs, 'statSync')
  try {
    expect(await inspectScenesForShots(root, request)).toBeNull()
    expect(read).not.toHaveBeenCalled()
    expect(stat.mock.calls.map(([file]) => path.basename(String(file)))).toEqual(['scene-blocking.json'])
  } finally { read.mockRestore(); stat.mockRestore() }
  expect(mayHaveShotBoard(root)).toBe(false)
  saveSceneBlocking(root, { projectId: project, sceneId: '01', expectedRevision: 0, patch: { canvasId: 'ice' } })
  expect(mayHaveShotBoard(root)).toBe(true)
  expect((await inspectScenesForShots(root, request))?.[0]).toMatchObject({ snapshot: { sceneId: '01', record: { revision: 1 } } })
  fs.unlinkSync(path.join(root, '.oxlyc/scene-blocking.json'))
  expect(mayHaveShotBoard(root)).toBe(false)
  expect(await inspectScenesForShots(root, request)).toBeNull()
})

it('checks one project directory per batch and isolates invalid canvas lookups', async () => {
  saveSceneBlocking(root, { projectId: project, sceneId: '01', expectedRevision: 0, patch: { canvasId: 'ice' } })
  const canvases = Array.from({ length: SHOT_REFERENCE_BATCH_SIZE }, (_, index) => ({ canvasId: index ? 'canvas-' + index : 'constructor' }))
  const stat = vi.spyOn(fs, 'statSync')
  try {
    const rows = await inspectScenesForShots(root, { projectId: project, canvases })
    expect(rows).toHaveLength(canvases.length)
    expect(rows?.[0]).toHaveProperty('error')
    expect(rows?.[1]).toMatchObject({ canvasId: 'canvas-1', snapshot: { sceneId: null, record: null } })
    expect(stat.mock.calls.filter(([file]) => String(file).endsWith('scene-blocking.json'))).toHaveLength(1)
    expect(stat.mock.calls.filter(([file]) => String(file).endsWith('project.json'))).toHaveLength(1)
  } finally { stat.mockRestore() }
  await expect(inspectScenesForShots(root, { projectId: project, canvases: [...canvases, { canvasId: 'other' }] })).rejects.toThrow()
})

it('reuses unchanged shots but detects external media, scripts and canvas remaps without a new board revision', async () => {
  const { blockingScriptCatalog } = await import('./scriptCatalog')
  const document = { importedScript: twoScenes, library: { scenes: [] }, sceneCanvases: { '01': 'ice' } }
  writeDramaDocument(root, project, 0, document)
  const catalog = blockingScriptCatalog(root, project, {})
  if (catalog.status !== 'ready') throw Error('Missing fixture script')
  const initial = saveSceneBlocking(root, { projectId: project, sceneId: '01', expectedRevision: 0,
    patch: { source: { revision: catalog.scenes[0].sourceRevision } },
    images: { A: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII=' } })
  const check = async (knownVersion?: string) => {
    const row = (await inspectScenesForShots(root, { projectId: project, canvases: [{ canvasId: 'ice', knownVersion }] }))?.[0]
    if (!row) throw Error('Missing fixture board')
    if ('error' in row) throw Error(row.error)
    return row
  }
  const first = await check()
  expect(first.snapshot).toMatchObject({ readyA: true, record: { revision: 1 } })
  expect(await check(first.version)).toEqual({ canvasId: 'ice', version: first.version })
  fs.unlinkSync(path.join(root, initial.record!.A.image!.mediaKey))
  const missing = await check(first.version)
  expect(missing.snapshot).toMatchObject({ readyA: false, record: { revision: 1 } })
  writeDramaDocument(root, project, 1, { ...document, importedScript: twoScenes.replace('站在门口', '坐在长椅上') })
  const edited = await check(missing.version)
  expect(edited.snapshot?.sourceIssue).toContain('剧本已修改')
  writeDramaDocument(root, project, 2, { ...document, sceneCanvases: { '01': 'other' } })
  expect((await check(edited.version)).snapshot).toMatchObject({ sceneId: null, record: null })
})

it('returns existing and new pen names for shots even without a registered scene or script', async () => {
  const { runBlockingTool } = await import('./toolService')
  const diagram = (name: string, color: string, videoId: string) => ({ id:'diagram-'+videoId, kind:'image', meta:{
    sceneDraftKey:'shot-blocking:'+videoId, blockingForVideoNodeId:videoId,
    shotBlockingCue:{ actors:[{ name, color, position:'门边' }] },
  } })
  const source = diagram('NOAH', '深蓝', 'v1')
  const newerDraft = diagram('NOAH', '浅紫', 'v2')
  const other = {...newerDraft, result:{id:'selected',type:'image',url:'https://example.test/selected.png',
    shotBlockingCue:{actors:[{name:'NOAH',color:'深红',position:'窗边'}]}}}
  const third = diagram('JO', '草绿', 'v3')
  const oldFile = {...diagram('LEE','黄色','v4'), prompt:'已编辑的草稿', result:{id:'old-file',type:'image',
    url:'https://example.test/old-drawing.png',provenance:{prompt:'LEE（靛蓝线）坐在窗边。'}}}
  const projectFile = path.join(root, '.oxlyc/project.json')
  fs.writeFileSync(projectFile, JSON.stringify({id:project, payload:{generationCanvases:[
    {id:'first',name:'01A',snapshot:{nodes:[source,third]}},
    {id:'second',name:'01B',snapshot:{nodes:[other,oldFile]}},
  ]}}))
  const query = async (sceneId: string, roleIds: string[]) => await runBlockingTool(root, project, {
    request:{action:'read',sceneId,roleIds},
  }) as {penColors:Record<string,string>;penColorOptions?:Record<string,string[]>}
  const result = await query('01B',['JO','NOAH','LIN','KAI'])
  expect(result.penColors).toMatchObject({NOAH:'深红',JO:'草绿'})
  expect(new Set(Object.values(result.penColors)).size).toBe(4)
  expect(result.penColors.LIN).toMatch(/色$/u)
  expect(await query('01B',['KAI','LIN','NOAH','JO'])).toEqual(result)
  expect(await query('01A',['NOAH'])).toMatchObject({penColors:{NOAH:'深蓝'}})
  expect(await query('01B',['LEE'])).toMatchObject({penColors:{LEE:'靛蓝'}})
  const unregistered = await query('01C',['NOAH','JO'])
  expect(unregistered.penColors).toEqual({JO:'草绿'})
  expect(unregistered.penColorOptions?.NOAH).toEqual(['深蓝','深红'])
  expect((await query('01B',[])).penColors).toEqual({})
  writeDramaDocument(root, project, 0, { importedScript: twoScenes, library: { scenes: [] } })
  expect(await query('01C',['JO'])).toMatchObject({status:'scene_not_found',penColors:{JO:'草绿'}})
  const registered = await runBlockingTool(root, project, { request:{action:'read',sceneId:'01',roleIds:[]} }) as {
    penColors:Record<string,string>;suggestedOnScreenCast:{id:string;penColor:string}[]
  }
  expect(registered.penColors).toEqual({})
  expect(registered.suggestedOnScreenCast).toContainEqual(expect.objectContaining({penColor:expect.stringMatching(/色$/u)}))
  expect(fs.existsSync(path.join(root,'.oxlyc/scene-blocking.json'))).toBe(false)
})

it('keeps the on-ice collision and the postgame conversation at their own moments, with the coach in the assigned role', async () => {
  const heading = 'SCENE 10 — 训练赛'
  const text = [heading, '场景：训练赛冰场 / 日', 'Northstar正在进行训练赛。', 'LUCAS带球突破。', '对方后卫突然从侧面撞击LUCAS。', 'LUCAS摔倒。',
    'DANIEL迅速滑向对方球员。', 'OPPONENT', '“Make me.”', '两人扭打在一起。', '裁判立刻吹哨，将两人分开。', '比赛结束。',
    'LUCAS摘下头盔，愤怒地看着DANIEL。', 'VICTOR走过来。'].join('\n')
  const scene = { heading, text, sceneId: '10', episode: '', sourceRevision: '' }
  const { blockingSceneCast } = await import('./scriptCatalog')
  const { emptyBlockingFrame } = await import('../shared/sceneBlocking')
  const cast = ['LUCAS BENNETT', 'DANIEL REED', 'OPPONENT', 'VICTOR HAYES'].map(name => ({ name, id: name }))
  const library: import('../shared/drama/model').DramaLibrary = { version:1, title:'训练赛', todos:[], scenes:[], assets:[{
    id:'v', category:'character', canonicalName:'VICTOR HAYES（主教练·场边便装）', name:'VICTOR HAYES', sourceName:'VICTOR HAYES',
    subject:'VICTOR HAYES', subjectId:'VICTOR HAYES', scope:'10', prompt:'', sourcePrompt:'', variant:'', isLead:false,
    archived:false, dependencies:[], states:[], usages:[{ sceneId:'10', sceneName:'训练赛', fragment:'', roleName:'VICTOR HAYES',
      roleKey:'v', fit:'', state:'' }],
  }] }
  const roster = [...cast.slice(0,3), ...blockingSceneCast(library, '10')]
  expect(roster.at(-1)).toMatchObject({ name:'VICTOR HAYES', coach:true })
  const frames = draftBlockingFrames(scene, roster, {})
  expect(frames.A.description).toMatch(/LUCAS带球突破.*对方后卫在LUCAS的侧面/u)
  expect(frames.A.prompt).not.toMatch(/VICTOR|裁判|摔倒/u)
  expect(frames.movement).toMatch(/带球突破.*侧面撞击.*摔倒.*滑向.*扭打.*分开.*走过来/u)
  expect(frames.B.description).toMatch(/比赛结束.*LUCAS摘下头盔.*DANIEL.*VICTOR走过来/u)
  expect(frames.B.description).not.toContain('摔倒')
  expect(frames.B.prompt).toContain('VICTOR HAYES（教练，穿本场教练服装')
  const selected = 'DANIEL迅速滑向对方球员。'
  const manual = draftBlockingFrames(scene, roster, {}, { sceneId:'10', revision:7, movement:selected, bindings:{},
    A:{ ...emptyBlockingFrame(), description:'指定开场。', actors:[{ id:'VICTOR HAYES', name:'VICTOR HAYES', x:24, y:29, facing:90 }] },
    B:{ ...emptyBlockingFrame(), description:selected } })
  expect(manual.A.prompt).toMatch(/教练.*场边/u)
  expect(manual.A.prompt).toContain('位于后排左侧，面向右方')
  expect(manual.A.description).toBe('指定开场。')
  expect(manual.B.description).toBe(selected)
  expect(manual.B.prompt).toMatch(/截至这一次走位：.*LUCAS摔倒.*DANIEL迅速滑向/u)
  expect(manual.B.prompt).not.toMatch(/摘下头盔|赛后动作/u)
})

it('suggests practical scene-wide positions without any video nodes, image model, or invented props', async () => {
  const script = ['SCENE 01 · 钥匙', '地点：大厅', '本场人物：林岚、程野、保安、播音员（画外音）',
    '林岚：“你把钥匙拿好。”', '程野：“我收着。”', '林岚把备用钥匙递给程野。',
    '保安走进大厅。', '程野走到窗边。', '程野站在窗旁。'].join('\n')
  writeDramaDocument(root, project, 0, { importedScript: script, library: { scenes: [] } })
  const { record } = await prepareSceneBlocking(root, project, '01')
  expect(record?.A.description).toContain('建议站位：林岚与程野')
  expect(record?.A.description).toContain('伸手能递接备用钥匙')
  expect(record?.A.prompt).not.toMatch(/保安|播音员/)
  expect(record?.movement).toContain('保安走进大厅')
  expect(record?.B.description).toContain('程野站在窗旁')
  expect(record?.A.image).toBeUndefined()
  expect(record?.bindings).toEqual({})
})

it('leaves approach distance for a later handoff and uses one suggested layout for pure dialogue', () => {
  const heading = 'SCENE 03 · 会面'
  const scene = { sceneId:'03', heading, episode:'', sourceRevision:'', text: [heading, '人物：林岚、程野', '林岚：“准备好了吗？”',
    '程野：“好了。”', '林岚走向程野。', '林岚将钥匙递给程野。'].join('\n') }
  const first = draftBlockingFrames(scene, [], {})
  expect(first.A.description).toContain('留出稍后靠近的路线')
  expect(first.A.description).not.toContain('伸手能递接')
  const steady = draftBlockingFrames({ ...scene, text: scene.text.split('林岚走向')[0] }, [], {})
  expect(steady.movement).toBe('')
  expect(steady.A.description).toContain('彼此保持视线畅通')
})

it('stages a team entrance in event order and keeps the later play, arena and crowd without putting a speaking coach on the ice', async () => {
  const heading = 'SCENE 17 — 比赛开始'
  const script = [heading, '时间：32:00—34:00', '场景：主场冰球馆 / 夜',
    '人物：ADRIAN CROSS、DANIEL REED、LUCAS BENNETT、VICTOR HAYES', '球馆灯光亮起。观众席座无虚席。',
    '大屏幕显示：', 'NORTHSTAR VS APEX FALCONS', '两队球员滑入冰场。Apex Falcons身穿客队球衣。ADRIAN CROSS出现在队伍中央。',
    '裁判将冰球放在中圈。LUCAS赢下开球。他迅速带球向前推进。Apex后卫上前封堵。DANIEL在侧翼卡住防守球员，为LUCAS创造空间。',
    'LUCAS完成射门。球被门将挡出。', '解说员', '“PLAY!”', '（比赛开始！）',
    '第二次进攻。Apex开始加强对LUCAS的身体冲撞。DANIEL不断回防，封堵对方的推进路线。',
    'VICTOR', '“Daniel, stay disciplined.”', '比分：0比0。'].join('\n')
  writeDramaDocument(root, project, 0, { importedScript: script, library: { scenes: [] } })
  const {record} = await prepareSceneBlocking(root, project, '17')
  expect(record?.bindings).toEqual({})
  expect(record?.A.prompt).toContain('观众席')
  expect(record?.A.prompt).toContain('集体入场以前')
  expect(record?.A.prompt).not.toMatch(/ADRIAN|DANIEL|LUCAS|VICTOR|Apex|裁判|门将|解说员|0比0|32:00|NORTHSTAR VS/i)
  expect(record?.movement).toMatch(/滑入冰场.*队伍中央.*裁判.*赢下开球.*带球.*后卫.*侧翼.*射门.*门将.*第二次进攻.*回防/u)
  expect(record?.B.description).toMatch(/第二次进攻.*对LUCAS的身体冲撞.*DANIEL不断回防/u)
  expect(record?.B.description).toMatch(/建议站位：.*DANIEL REED在进攻方与己方球门之间/u)
  expect(record?.B.description).toMatch(/建议站位：.*LUCAS BENNETT与对方逼抢球员保持近身对抗距离/u)
  expect(record?.B.prompt).toContain('Apex Falcons（用球员群像表示')
  expect(record?.B.prompt).not.toMatch(/VICTOR|解说员|0比0|32:00|NORTHSTAR VS/i)
})

it('keeps later entrants out of an empty opening and records departure, off-screen mentions and individual re-entry', () => {
  const heading = 'SCENE 03 · 教室'
  const text = [heading, '人物：马宁、岑言、陈芳', '屋内空无一人。', '学生们走入教室。马宁站在队伍中间。',
    '岑言随后走到窗边。陈芳站在门旁。马宁和岑言离开教室。陈芳提到马宁。岑言重新走进教室。'].join('\n')
  const result = draftBlockingFrames({ heading, sceneId:'03', episode:'', sourceRevision:'', text }, [], {})
  expect(result.A.prompt).not.toMatch(/马宁|岑言|陈芳/)
  const pens = result.B.prompt.split('\n').find(line => line.startsWith('人物轮廓用笔'))
  expect(pens).toContain('岑言 ')
  expect(pens).toContain('陈芳 ')
  expect(pens).not.toMatch(/马宁|岑言随后/)
})

it('uses one prompt per image with concrete scene evidence, persistent character colors and no fabricated coordinates', async () => {
  writeDramaDocument(root, project, 0, { importedScript: twoScenes, library: { scenes: [] } })
  expect(listPreparationSceneIds(root, project)).toEqual(['01', '02'])
  const [first, concurrent] = await Promise.all([prepareSceneBlocking(root, project, '01'), prepareSceneBlocking(root, project, '01')])
  expect(concurrent).toEqual(first)
  expect(first.record?.movement).toBe('丹尼尔走到维克托面前。')
  expect(first.record?.A.prompt).toContain('维克托站在长椅旁。')
  expect(first.record?.A.prompt).not.toContain('播音员')
  expect(first.record?.A.prompt).not.toContain('走到维克托面前')
  expect(first.record?.A).toMatchObject({ promptOrigin: 'local', actors: [] })
  expect(first.record?.B.prompt).toContain('丹尼尔走到维克托面前')
  expect(first.colors?.['丹尼尔']).not.toBe(first.colors?.['维克托'])
  const other = await prepareSceneBlocking(root, project, '02')
  expect(other.record?.movement).toBe('')
  expect(other.record?.B.prompt).toBe('')
  expect(other.colors?.['丹尼尔']).toBe(first.colors?.['丹尼尔'])
  const revised = saveSceneBlocking(root, { projectId: project, sceneId: '01', expectedRevision: first.record!.revision, patch: { A: { prompt: '我的开场图提示词' } } })
  expect((await prepareSceneBlocking(root, project, '01')).record).toEqual(revised.record)
  expect(revised.record?.A.promptOrigin).toBeUndefined()
})

it('does not reuse a stale script or choose between conflicting copies of the same scene', async () => {
  registerChatScript(root, project, 'BOT 剧本', twoScenes)
  registerChatScript(root, project, '另一份剧本', 'SCENE 02 · 办公室\n王安坐在桌后。')
  const a = await prepareSceneBlocking(root, project, '01')
  expect(a.record?.source?.sourceKey).toBeTruthy()
  await expect(prepareSceneBlocking(root, project, '02')).rejects.toThrow('多份剧本')
  const original = registerChatScript(root, project, 'BOT 剧本', twoScenes)
  registerChatScript(root, project, 'BOT 剧本', twoScenes.replace('长椅旁', '桌旁'), original.revision)
  await expect(prepareSceneBlocking(root, project, '01')).rejects.toThrow('剧本已修改')
})

it('shares an imported scene with an identical BOT copy and preserves the original revision and adopted image', async () => {
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings'))
  try {
    const { runBlockingTool } = await import('./toolService')
    const registered = registerChatScript(root, project, 'BOT 里的同一剧本', twoScenes.replace(/\n/g, '\r\n'))
    writeDramaDocument(root, project, 0, { importedScript: twoScenes, library: { scenes: [] } })
    expect(listPreparationSceneIds(root, project)).toEqual(['01', '02'])
    const { record } = await prepareSceneBlocking(root, project, '01')
    expect(record?.source?.revision).toBeTruthy()
    const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII='
    const ready = saveSceneBlocking(root, { projectId: project, sceneId: '01', expectedRevision: record!.revision, patch: {}, images: { A: image } })
    const params = { sceneId: '01', sourceKey: registered.sourceKey }
    const read = await runBlockingTool(root, project, { request: { action: 'read', ...params } })
    expect(read).toMatchObject({ sourceRevision: ready.record!.source!.revision, readyA: true })
    const { prompt, description, actors, anchors } = ready.record!.A
    const same = await runBlockingTool(root, project, { request: { action: 'save', ...params, expectedRevision: ready.record!.revision,
      sourceRevision: ready.record!.source!.revision, patch: { A: { prompt, description, actors, anchors } } } })
    expect(same).toEqual(ready)
  } finally { vi.unstubAllEnvs() }
})

it('keeps authored prompts or completed manual images usable even without a matching script', async () => {
  const init = saveSceneBlocking(root, { projectId: project, sceneId: '附场', expectedRevision: 0, patch: {
    A: { prompt: '用户写的开场提示词' }, movement: '赵明从门边走到桌前。',
  } })
  const s = await prepareSceneBlocking(root, project, '附场')
  expect(s.record?.A).toEqual(init.record!.A)
  expect(s.record?.B.prompt).toContain('赵明从门边走到桌前。')
  expect((await prepareSceneBlocking(root, project, '附场')).record?.revision).toBe(s.record?.revision)
})

it('requires actual scene content', async () => {
  writeDramaDocument(root, project, 0, { importedScript: 'SCENE 09 · 空标题', library: { scenes: [] } })
  await expect(prepareSceneBlocking(root, project, '09')).rejects.toThrow('只有标题')
  expect(inspectSceneBlocking(root, { projectId: project, sceneId: '09' }).record).toBeNull()
})

it('keeps automatic matches live across node edits and preserves saved manual selections', async () => {
  const file = path.join(root, '.oxlyc/project.json')
  const write = (opening: string) => fs.writeFileSync(file, JSON.stringify({ id: project, payload: { generationCanvases: [
    { id: 'ice', name: '01', snapshot: { nodes: [{ id: 'shot', kind: 'video', title: '镜头 1', prompt: opening }] } }
  ] } }))
  write('开场站位')
  writeDramaDocument(root, project, 0, { importedScript: twoScenes, sceneCanvases: { '01': 'ice' }, library: { scenes: [] } })
  const lookup = { projectId: project, sceneId: '01' }
  const prepared = await prepareSceneBlocking(root, project, '01')
  expect(prepared.record).toMatchObject({ revision: 1, bindings: {} })
  const legacy = path.join(root, '.oxlyc/scene-blocking.json')
  const document = JSON.parse(fs.readFileSync(legacy, 'utf8'))
  document.records[0].bindings = { shot: 'A' } // the old preparer saved this guess with the initial frames
  fs.writeFileSync(legacy, JSON.stringify(document))
  expect(inspectSceneBlocking(root, lookup).record?.bindings).toEqual({})
  const script = '北风刮得很紧。'.repeat(720) + '丹尼尔站在窗前。'
  write('【素材引用】\n' + '道具。'.repeat(125) + '\n【剧本原文】\n' + script + '\n【运镜】\n拉远。')
  const { runBlockingTool } = await import('./toolService')
  const request = (offset = 0) => runBlockingTool(root, project, { request: { action: 'read', sceneId: '01', shotKey: 'shot', offset } })
  expect(await request()).toMatchObject({ shotExcerpt: { text: script.slice(0,4000), nextOffset: 4000 } })
  expect(await request(4000)).toMatchObject({ shotExcerpt: { text: script.slice(4000), nextOffset: null } })
  write('【剧本原文】\n丹尼尔站在门口。丹尼尔走到窗前。')
  expect(await request()).toMatchObject({ shotDirection: expect.stringMatching(/结束站位：[^。]*窗前/u) })
  write('【剧本原文】\n丹尼尔站在窗前。丹尼尔走到柜台旁。')
  expect(await request()).toMatchObject({ shotDirection: expect.stringMatching(/结束站位：[^。]*柜台旁/u) })
  saveSceneBlocking(root, { ...lookup, expectedRevision: 1, patch: { bindings: { shot: 'A' } } })
  expect((await prepareSceneBlocking(root, project, '01')).record?.bindings).toEqual({ shot: 'A' })
  expect(await request()).toMatchObject({ shotDirection: expect.stringContaining('丹尼尔站在门口') })
})

it('recognizes a script-only scene canvas read-only and binds that exact canvas on prepare', async () => {
  const file = path.join(root, '.oxlyc/project.json')
  const canvases = [{ id: 'script', name: '原文', snapshot: { nodes: [{ id: 'script-node', kind: 'text', prompt: twoScenes }] } },
    { id: 'first', name: '1' }, { id: 'free', name: '自由画布' }]
  const persist = () => fs.writeFileSync(file, JSON.stringify({ id: project, payload: { generationCanvases: canvases } }))
  persist()
  // The production/video gate still treats unrelated/unbound canvases as free.
  const editor = (canvasId: string) => inspectEditorScene(root, { projectId: project, canvasId })
  expect(inspectSceneBlocking(root, { projectId: project, canvasId: 'first' }).sceneId).toBeNull()
  expect(editor('first')).toMatchObject({ sceneId: '01', record: null })
  expect(fs.existsSync(path.join(root, '.oxlyc/scene-blocking.json'))).toBe(false)
  expect(editor('free').sceneId).toBeNull()
  await expect(prepareCanvasSceneBlocking(root, { projectId: project, sceneId: '02', canvasId: 'first' })).rejects.toThrow('关联')
  canvases.push({ id: 'duplicate', name: '1' })
  persist()
  expect(editor('first').sceneId).toBeNull()
  canvases.pop()
  persist()
  writeDramaDocument(root, project, 0, { library: { scenes: [] }, sceneCanvases: { '01': '' } })
  expect(editor('first').sceneId).toBeNull()
  writeDramaDocument(root, project, 1, { library: { scenes: [] }, sceneCanvases: { '01': 'free' } })
  expect(editor('first').sceneId).toBeNull()
  writeDramaDocument(root, project, 2, { library: { scenes: [] } })
  const scoped = { projectId: project, canvasId: 'first', sceneId: '01' }
  const saved = await prepareCanvasSceneBlocking(root, scoped)
  expect(saved.record?.canvasId).toBe('first')
  expect(inspectSceneBlocking(root, { projectId: project, canvasId: 'first' }).record?.revision).toBe(saved.record?.revision)
  expect(await prepareCanvasSceneBlocking(root, scoped)).toEqual(saved)
})

it('keeps a blank canvas with the same number as competing scripts unbound', () => {
  fs.writeFileSync(path.join(root, '.oxlyc/project.json'), JSON.stringify({ id: project, payload: { generationCanvases: [{ id: 'canvas', name: '01' }] } }))
  registerChatScript(root, project, '第一稿', twoScenes)
  registerChatScript(root, project, '另一部戏', 'SCENE 01 · 机场\n林文站在窗边。')
  expect(inspectEditorScene(root, { projectId: project, canvasId: 'canvas' }).sceneId).toBeNull()
})

it('resolves the people in the incident, separates ensemble members and period names, and excludes metadata and later locations', () => {
  const heading = 'SCENE 01 · 场馆事故'
  const text = [heading, '时间：00:00—02:00', '场景：场馆 / 夜', '【前三秒强钩子】', '玻璃飞向观众席。', '观众席尖叫。', '裁判吹响哨声。',
    '冰面上，JULES WEST倒在地上。', 'OWEN跪在他身边。', 'OWEN', '"Stay here."', '场边，经理MARK HILL冲进通道。', '画面闪回——',
    'JUNE PARK站在机场。', '片名出现：', 'THE RIDER'].join('\n')
  const roster = [{ id:'lead', name:'ALEX STONE / OWEN FOX' }, { id:'rival', name:'JULES WEST' }, { id:'manager',name:'MARK HILL' },
    { id:'staff', name:'工作人员与媒体群像（裁判·队医·记者·观众）' }, { id:'later',name:'JUNE PARK' }]
  const identity = blockingIdentityContext('前言。数年后，他改名为ALEX STONE。\nOWEN受伤退役。五年后，他改名ALEX，前往新的城市。')
  const scene = {sceneId:'01', heading, text, episode:'',sourceRevision:''}
  const roles = sceneBlockingPromptCast(scene, roster, identity)
  expect(roles).toEqual(expect.arrayContaining([{id:'lead',name:'OWEN FOX'},{id:'rival',name:'JULES WEST'},{id:'裁判',name:'裁判'},{id:'观众',name:'观众'}]))
  expect(roles).toHaveLength(5)
  const frame = draftBlockingFrames(scene,roster,{裁判:'hsl(220.1, 70%, 34%)',manager:'hsl(224.8, 70%, 46%)'},null,identity)
  expect(frame.A.prompt).toContain('JULES WEST倒在地上。 OWEN跪在他身边。')
  expect(frame.A.prompt).not.toMatch(/ALEX|JUNE|THE RIDER|时间|强钩子|队医|记者/)
  expect(frame.A.prompt).toMatch(/裁判 深天蓝色/)
  expect(frame.A.prompt).toMatch(/MARK HILL 天蓝色/)
  expect(frame.movement).toBe('场边，经理MARK HILL冲进通道。')
  const other = {...scene,text: heading + '\nALEX站在窗边。'}
  expect(sceneBlockingPromptCast(other,roster,identity)).toEqual([{id:'lead',name:'ALEX STONE'}])
  const partners = [{id:'pair',name:'JULES WEST / MARK HILL'}]
  const both = sceneBlockingPromptCast({...scene,text:heading+'\nJULES站在门口。MARK坐在旁边。'},partners)
  expect(new Set(both.map(p=>p.id)).size).toBe(2)
})

it('offers corrections to old local drafts without changing the adopted image, manual prompt, or manually edited description', async () => {
  const script = 'SCENE 01 · 雨夜\n时间：夜\nLIN FOX倒在地上。\nADA跪在他身边。\nADA\n"Stay here."\nEVAN COLE走到门口。'
  writeDramaDocument(root,project,0,{importedScript:script,library:{scenes:[]}})
  const original = saveSceneBlocking(root,{projectId:project,sceneId:'01',expectedRevision:0,patch:{
    movement:'EVAN COLE走到门口。', A:{prompt:'旧本地稿，时间占一处。',promptOrigin:'local',description:'ADA跪在他身边。'},
    B:{prompt:'我手写的终态。',description:'保留。'}}, images:{A:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII='}})
  const preview = previewLocalBlockingDraft(root,project,'01')
  expect(preview.A?.description).toContain('LIN FOX倒在地上')
  expect(preview.B).toBeUndefined()
  expect(preview.roleIds).toContain('lin fox')
  expect(inspectSceneBlocking(root,{projectId:project,sceneId:'01'})).toEqual(original)
  saveSceneBlocking(root,{projectId:project,sceneId:'01',expectedRevision:original.record!.revision,patch:{A:{description:'用户另选的定格瞬间。'}}})
  expect(previewLocalBlockingDraft(root,project,'01').A?.description).toBe('用户另选的定格瞬间。')
})

it('restores an old local spatial cue for renderer and MCP shot reads without rewriting the accepted diagram or a manual edit', async () => {
  const script = 'SCENE 01 · 冰场\nLIN FOX倒在地上。\nADA跪在他身边。'
  const request = { projectId: project, sceneId: '01' }
  writeDramaDocument(root, project, 0, { importedScript: script, library: { scenes: [] }, sceneCanvases: { '01': 'ice' } })
  const frame = { prompt: '简化地面轮廓与真实场景地标，以带朝向的人形色块和姓名标注人物。', promptOrigin: 'local' as const, description: 'ADA跪在他身边。' }
  const original = saveSceneBlocking(root, { ...request, expectedRevision: 0, patch: { A: frame },
    images: { A: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII=' } })
  const file = path.join(root, '.oxlyc/scene-blocking.json')
  const before = fs.readFileSync(file)
  const { inspectSceneForShot } = await import('./prepare')
  const { projectShotCue } = await import('../capabilityCore/canvasBlocking')
  const { runBlockingTool } = await import('./toolService')
  const repository = await import('../projects/repository')
  const dir = vi.spyOn(repository, 'projectDirById').mockReturnValue(root)
  try {
    const corrected = 'LIN FOX倒在地上。 ADA跪在他身边。'
    const projected = inspectSceneForShot(root, { projectId: project, canvasId: 'ice' })
    expect(projected.record?.A).toEqual({ ...original.record!.A, description: corrected })
    expect((await inspectScenesForShots(root, { projectId: project, canvases: [{ canvasId: 'ice' }] }))?.[0])
      .toMatchObject({ canvasId: 'ice', snapshot: projected })
    expect(projectShotCue(project, 'ice', ['s1'])).toContain(corrected)
    const read = () => runBlockingTool(root, project, { request: { action: 'read', sceneId: '01', shotKey: 'scene-default' } })
    expect(await read()).toMatchObject({ shotDirection: expect.stringContaining(corrected) })
    expect(fs.readFileSync(file)).toEqual(before)
    expect(inspectSceneBlocking(root, request)).toEqual(original)
    const description = '用户选定的时刻，ADA已站起。'
    saveSceneBlocking(root, { ...request, expectedRevision: 1, patch: { A: { description } }, images: {
      A: 'data:image/png;base64,' + fs.readFileSync(path.join(root, original.record!.A.image!.mediaKey)).toString('base64'),
    } })
    expect(await read()).toMatchObject({ shotDirection: expect.stringContaining(description) })
    expect(projectShotCue(project, 'ice', ['s1'])).not.toContain(corrected)
  } finally { dir.mockRestore() }
})

it('prepares, reads and places the hockey scene on its linked canvas and never places an explicitly unlinked scene', async () => {
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings'))
  try {
    const { runBlockingTool } = await import('./toolService')
    const script = twoScenes.replace('SCENE 02', 'SCENE 07')
    const initial = (sceneId: string) => saveSceneBlocking(root, { projectId: project, sceneId, expectedRevision: 0,
      patch: { ...(sceneId === '01' && { canvasId: 'press' }), A: { prompt: '开场俯视图' } } })
    initial('01')
    initial('07')
    const node = (id: string, scene: string) => ({ id, kind: 'video', title: 'SCENE ' + scene + ' · 节点 01' })
    const canvases = [{ id: 'ice', name: '1-1', snapshot: { nodes: [node('hockey', '01'), node('stray', '07')] } },
      { id: 'press', name: '1-7', snapshot: { nodes: [node('reporters', '07')] } }]
    fs.writeFileSync(path.join(root, '.oxlyc/project.json'), JSON.stringify({ id: project, payload: { generationCanvases: canvases } }))
    writeDramaDocument(root, project, 0, { importedScript: script, library: { scenes: [{ id: '01' }, { id: '07' }] },
      sceneCanvases: { '01': 'ice', '07': '' } })
    await expect(prepareCanvasSceneBlocking(root, { projectId: project, sceneId: '01', canvasId: 'press' })).rejects.toThrow('不匹配')
    expect((await prepareCanvasSceneBlocking(root, { projectId: project, sceneId: '01', canvasId: 'ice' })).canvasId).toBe('ice')
    const read = (sceneId: string) => runBlockingTool(root, project, { request: { action: 'read', sceneId } })
    expect(await read('01')).toMatchObject({ canvasId: 'ice', shots: { total: 1, entries: [{ nodeId: 'hockey' }] } })
    expect(await read('07')).toMatchObject({ canvasUnlinked: true, shots: { total: 0 } })
    const place = vi.fn().mockResolvedValue({ canvasId: 'ice' })
    const deliver = (sceneId: string) => runBlockingTool(root, project, { request: { action: 'place', sceneId, expectedRevision: 1 } }, place)
    await expect(deliver('07')).rejects.toThrow('关联画布')
    expect(place).not.toHaveBeenCalled()
    await deliver('01')
    expect(place).toHaveBeenCalledWith('canvas.scene', expect.objectContaining({ request: expect.objectContaining({ scene: 'ice' }) }), 20000)
  } finally { vi.unstubAllEnvs() }
})

it('reserves future scene shots and resolves MCP shot reads and edits only to a unique local node', async () => {
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings'))
  try {
    const { runBlockingTool } = await import('./toolService')
    const request = (data: Record<string, unknown>) => runBlockingTool(root, project, { request: { sceneId: '01', ...data } })
    const writeNodes = (nodes: { id: string; title: string; kind: string }[]) => fs.writeFileSync(
      path.join(root, '.oxlyc/project.json'), JSON.stringify({ id: project, payload: { generationCanvases: [
        { id: 'ice', name: '1-1', snapshot: { nodes } }, { id: 'hall', name: '1-2', snapshot: { nodes: [{ id: 'hall-99', title: 'SCENE 02 · 镜头 1', kind: 'video' }] } },
      ] } }))
    writeNodes([])
    writeDramaDocument(root, project, 0, { importedScript: twoScenes, library: { scenes: [] }, sceneCanvases: { '01': 'ice', '02': 'hall' } })
    const source = await request({ action: 'read' }) as { sourceRevision: string }
    const save = (expectedRevision: number, patch: Record<string, unknown>) => request({ action: 'save', expectedRevision, sourceRevision: source.sourceRevision, patch })
    const read = (shotKey: string) => request({ action: 'read', shotKey })
    const frame = (description: string) => ({ description, prompt: '', actors: [], anchors: [] })
    await save(0, { A: frame('丹尼尔在入口'), B: frame('维克托在椅背后'), bindings: { 'scene-default': 'A' },
      shotPositions: { 'shot-number:3': { start: '在窗前', end: '在门外' } } })
    expect(await read('unknown-id')).toMatchObject({ shotDirection: '' })
    await expect(save(1, { bindings: { 'unknown-id': 'A' } })).rejects.toThrow('唯一定位')
    writeNodes([{ id: 'take1', title: '近景', kind: 'video' }, { id: 'take2', title: '近景', kind: 'video' },
      { id: 'take3', title: 'SCENE 01 · 节点 03', kind: 'video' }, { id: 'stray', title: 'SCENE 02 · 节点 03', kind: 'video' }])
    expect(await read('take1')).toMatchObject({ shotDirection: expect.stringContaining('丹尼尔在入口') })
    expect(await read('take3')).toMatchObject({ shotDirection: expect.stringMatching(/在窗前.+在门外/u) })
    for (const key of ['近景', 'hall-99', 'stray']) {
      expect(await read(key)).toMatchObject({ shotDirection: '' })
      await expect(save(1, { bindings: { [key]: 'B' } })).rejects.toThrow('唯一定位')
    }
    await save(1, { bindings: { take2: 'reverse' }, shotPositions: { 'SCENE 01 · 节点 03': { start: '椅后', end: '窗前' } } })
    expect(await read('take2')).toMatchObject({ shotDirection: expect.stringMatching(/维克托在椅背后.+丹尼尔在入口/u) })
    expect(await read('shot-number:3')).toMatchObject({ shotDirection: expect.stringMatching(/椅后.+窗前/u) })
    await save(2, { shotPositions: { take3: null } })
    expect(await read('take3')).toMatchObject({ shotDirection: expect.stringMatching(/在窗前.+在门外/u) })
    // Physical placement on canvas and creation order differ from the screenplay.
    writeNodes([3, 1, 2].map(n => ({ id:'take' + n, kind:'video', title:'SCENE 01 · 节点 0' + n,
      locked: n === 3, status: n === 1 ? 'running' : 'success' })))
    expect(await request({ action:'read' })).toMatchObject({ shots: { entries: [
      { nodeId:'take1',nextNodeId:'take2',cueWriteBlockReason:'generation_pending',nodeStatus:'running' },
      { nodeId:'take2',previousNodeId:'take1',nextNodeId:'take3' },
      { nodeId:'take3',previousNodeId:'take2',cueWriteBlockReason:'node_locked' },
    ] } })
    await expect(save(3, { shotEndpoints: { take3: { start:{fromShotId:'take1'} } } })).rejects.toThrow('相邻')
    await expect(save(3, { shotEndpoints: { take2: { start:{fromShotId:'hall-99'} } } })).rejects.toThrow('相邻')
    await save(3, { movement:'本场有人换位', shotEndpoints: { take1:{end:'A'}, take2:{start:{fromShotId:'take1'},end:'B'}, take3:{start:{fromShotId:'take2'}} } })
    expect(await read('take2')).toMatchObject({ shotEndpoints:{start:{source:'previous',slot:'A'},end:{slot:'B'}},
      shotDirection:expect.stringMatching(/丹尼尔在入口.+维克托在椅背后/u) })
    expect(await read('take3')).toMatchObject({ shotEndpoints:{start:{source:'previous',slot:'B'},end:{text:'在门外'}} })
    await save(4, { shotEndpoints: { take2:{end:'A'} } })
    expect(await read('take3')).toMatchObject({ shotEndpoints:{start:{source:'previous',slot:'A'}} })
  } finally { vi.unstubAllEnvs() }
})

it('previews and submits verified legacy drafts with the actual rink and preserves adopted frames and authored blocking', async () => {
  const sceneId = '17', lookup = { projectId: project, sceneId }
  const script = 'SCENE 17 · 比赛开始\n场景：Northstar主场冰球馆 / 夜\n队长站在球门旁。\n队长滑到蓝线附近。'
  writeDramaDocument(root, project, 0, { importedScript: script, library: { scenes: [] }, sceneCanvases: { '17': 'ice' } })
  const prompt = '单幅场次站位图，SCENE 17 — 比赛开始。\n简化地面轮廓与真实场景地标，以带朝向的人形色块和姓名标注人物。'
  const anchors = [{ label: '人工锚点', x: 43, y: 21 }]
  const manual = '用户确定的左场站位'
  const original = saveSceneBlocking(root, { ...lookup, expectedRevision: 0, patch: { movement: '队长滑到蓝线附近。',
    A: { promptOrigin: 'local', prompt, description: manual, anchors }, B: { promptOrigin: 'local', prompt, description: '用户确定的终点' } } })
  const preview = inspectEditorScene(root, lookup)
  expect(preview.record!.A).toMatchObject({ prompt: expect.stringContaining('Northstar主场冰球馆'), description: manual, anchors })
  expect(preview.record!.B.prompt).toContain('冰球杆')
  expect(inspectSceneBlocking(root, lookup)).toEqual(original)
  const { captureBlockingImage } = await import('../shared/blockingImageDelivery')
  const capture = (value: string) => captureBlockingImage({ sceneBlockingSceneId: sceneId, sceneBlockingSlot: 'A' }, value, project, 'ice',
    async q => inspectSceneBlocking(root, q), async q => previewLocalBlockingDraft(root, project, q.sceneId))
  expect((await capture(prompt))?.plan?.renderedLocalPrompt).toBe(preview.record!.A.prompt)
  await expect(capture('用户改过的节点词')).resolves.toEqual({ prompt: '用户改过的节点词' })
  const { BlockingGenerationQueue } = await import('./generationQueue')
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII='
  const submitted: string[] = []
  let status = ''
  const queue = new BlockingGenerationQueue({
    prepare: prepareSceneBlocking, inspect: () => inspectSceneBlocking(root, lookup), save: saveSceneBlocking, validate: () => {},
    submit: async (_job, _attempt, text) => { submitted.push(text); return { id: 'fixture', kind: 'text_to_image',
      status: 'succeeded', assets: [{ type: 'image', url: png }], raw: null } },
    query: async () => { throw Error('Unexpected query') }, image: async () => png,
  }, job => { status = job.status }, 1)
  queue.start(root, { ...lookup, modelKey: 'fixture', vendor: 'fixture', grantId: 'fixture' })
  await vi.waitFor(() => expect(status).toBe('complete'))
  expect(submitted).toEqual([preview.record!.A.prompt, preview.record!.B.prompt])
  const ready = inspectSceneBlocking(root, lookup)
  expect(ready).toMatchObject({ readyA: true, readyB: true, record: { A: { description: manual, anchors } } })
  expect(await prepareSceneBlocking(root, project, sceneId)).toEqual(ready)
})

it('preserves the submitted legacy prompt while an existing image receipt is waiting for recovery', async () => {
  const { createHash } = await import('node:crypto')
  const sceneId = '17', lookup = { projectId: project, sceneId }
  writeDramaDocument(root, project, 0, { importedScript: 'SCENE 17 · 比赛开始\n场景：冰球馆\n队长站在球门旁。', library: { scenes: [] } })
  const prompt = '单幅场次站位图，SCENE 17 — 比赛开始。简化地面轮廓与真实场景地标，以带朝向的人形色块和姓名标注人物。'
  const original = saveSceneBlocking(root, { ...lookup, expectedRevision: 0, patch: { A: { prompt, promptOrigin: 'local' } } })
  const directory = path.join(root, '.oxlyc/scene-blocking-tasks')
  fs.mkdirSync(directory)
  const file = path.join(directory, createHash('sha256').update(sceneId).digest('hex') + '.json')
  fs.writeFileSync(file, JSON.stringify({ ...lookup, modelKey: 'fixture', vendor: 'fixture', status: 'recoverable', slot: 'A',
    attempt: { id: 'original', slot: 'A', signature: 'original-prompt' } }))
  expect(inspectEditorScene(root, lookup)).toEqual(original)
  expect(await prepareSceneBlocking(root, project, sceneId)).toEqual(original)
})

it('recovers the missed hockey movement from an untouched accepted A without regenerating it, or reviving a deliberately static scene', async () => {
  const sceneId = '17', q = { projectId: project, sceneId }
  const script = 'SCENE 17 — 比赛开始\n场景：Northstar 冰球馆\n球馆灯光亮起。\n观众席座无虚席。\nLUCAS\n“Go!”\n两队球员滑入冰场。\nDANIEL不断回防，封堵对方的推进路线。'
  const description = '球馆灯光亮起。 观众席座无虚席。'
  const prompt = ['单幅场次站位图，SCENE 17 — 比赛开始。从上向下 45° 斜俯拍全景，人物脚下位置与相对距离清楚可见。',
    '简化地面轮廓与真实场景地标，以带朝向的人形色块和姓名标注人物。画外声音留在画外。',
    '开场关系：' + description, '只画动作发生前的一个瞬间。剧本没有指定的方位作为建议站位，保持人物与地标易于辨认。'].join('\n')
  writeDramaDocument(root, project, 0, { importedScript: script, library: { scenes: [] } })
  const { blockingScriptCatalog } = await import('./scriptCatalog')
  const catalog = blockingScriptCatalog(root, project, {})
  if (catalog.status !== 'ready') throw Error('Missing fixture script')
  const source = { revision: catalog.scenes[0].sourceRevision }
  saveSceneBlocking(root, { ...q, expectedRevision: 0, patch: { source, A: { promptOrigin: 'local', description, prompt } } })
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII='
  const original = saveSceneBlocking(root, { ...q, expectedRevision: 1, patch: {}, images: { A: png } })
  const { inspectSceneForShot } = await import('./prepare')
  const { blockingBatchRow } = await import('../shared/blockingBatch')
  const { resolveBlockingShot } = await import('../shared/blockingShot')
  const file = path.join(root, '.oxlyc/scene-blocking.json')
  const before = fs.readFileSync(file)
  const receipt = path.join(root, '.oxlyc/scene-blocking-tasks', (await import('node:crypto')).createHash('sha256').update(sceneId).digest('hex') + '.json')
  fs.mkdirSync(path.dirname(receipt))
  fs.writeFileSync(receipt, JSON.stringify({ ...q, vendor: 'original', modelKey: 'original', status: 'recoverable', slot: 'A',
    attempt: { id: 'paid', slot: 'A', signature: 'as-submitted' } }))
  expect(inspectEditorScene(root, q)).toEqual(original)
  expect((await prepareSceneBlocking(root, project, sceneId)).record?.movement).toBe('')
  fs.unlinkSync(receipt)
  const editor = inspectEditorScene(root, q), shot = inspectSceneForShot(root, q)
  expect(editor.record?.A).toEqual(original.record?.A)
  expect(editor.record?.B.description).toContain('DANIEL不断回防')
  expect(shot.record?.movement).toContain('两队球员滑入冰场')
  expect(resolveBlockingShot(shot, ['unassigned'])).toBe('')
  expect(blockingBatchRow(sceneId, editor)).toMatchObject({ missing: ['B'], total: 2 })
  expect(fs.readFileSync(file)).toEqual(before)
  const { BlockingGenerationQueue } = await import('./generationQueue')
  const submitted: string[] = []
  let status = ''
  const queue = new BlockingGenerationQueue({ inspect: () => inspectSceneBlocking(root, q), prepare: prepareSceneBlocking,
    validate: () => {}, save: saveSceneBlocking, image: async () => png, query: () => { throw Error('Unexpected receipt') },
    submit: async (_job, attempt, text, reference) => { submitted.push(attempt.slot); expect(text).toContain('DANIEL不断回防'); expect(reference).toBe(original.record?.A.image?.url)
      return { id: 'fixture', kind: 'image_edit', status: 'succeeded', assets: [{ type: 'image', url: png }], raw: null } },
  }, job => { status = job.status }, 1)
  queue.start(root, { ...q, modelKey: 'fixture', vendor: 'fixture', slots: ['B'], grantId: 'fixture' })
  await vi.waitFor(() => expect(status).toBe('complete'))
  expect(submitted).toEqual(['B'])
  const prepared = await prepareSceneBlocking(root, project, sceneId)
  expect(prepared.record?.A).toEqual(original.record?.A)
  expect(prepared).toMatchObject({ readyA: true, readyB: true, record: { movement: editor.record?.movement } })
  const staticScene = saveSceneBlocking(root, { ...q, expectedRevision: prepared.record!.revision, patch: { movement: '', B: { prompt: '', description: '' } } })
  expect(await prepareSceneBlocking(root, project, sceneId)).toEqual(staticScene)
})

it('makes the selected project writing skill and storyboard rules available through the same scene read', async () => {
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings'))
  try {
    const { setWritingDirectory, listDirectoryWritingSkills } = await import('../dramaAssets/writingDirectory')
    const { setProjectPromptSkill } = await import('../dramaAssets/writingSettings')
    const { runBlockingTool } = await import('./toolService')
    const directory = path.join(root, 'skill-library')
    fs.mkdirSync(directory)
    fs.writeFileSync(path.join(directory, 'spatial-writing.md'), '# Staging\nUse diagonal shading on scene landmarks.')
    setWritingDirectory(directory)
    setProjectPromptSkill(root, project, listDirectoryWritingSkills()[0].id)
    writeDramaDocument(root, project, 0, { importedScript: twoScenes, library: { scenes: [] } })
    const result = await runBlockingTool(root, project, { request: { action: 'read', sceneId: '01' } })
    expect(result).toMatchObject({ skill: expect.stringContaining('45°'), writingSkill: { content: expect.stringContaining('diagonal shading') } })
  } finally { vi.unstubAllEnvs() }
})
it('converts the old template on submission, keeping the cast, scene and blocking notes', () => {
  const action = 'JACK 倒在围板旁，NOAH 跪在他身边。'
  const old = '简化地面轮廓与真实场景地标。每位在场人物只用一个带朝向的色块，旁注本场使用的姓名或职务。' + action
  const outgoing = blockingLineArtPrompt(old)
  expect(outgoing).toBe(action + '\n' + blockingLineArtStyle)
  expect(blockingLineArtPrompt(outgoing)).toBe(outgoing)
  expect(blockingLineArtPrompt('')).toBe('')
})

it('draws the script venue and sports equipment without printing internal palette values', () => {
  const base = { sceneId:'17', heading:'SCENE 17 — 比赛开始', episode:'', sourceRevision:'', locationAsset:'Northstar 主场冰球馆' }
  const at = (location: string, action: string) => ({
    ...base, text: base.heading + '\n' + (location && '场景：' + location + '\n') + action,
  })
  const rink = draftBlockingFrames(at('', '球员滑入冰场。裁判将冰球放在中圈。队长滑向球门。'), [], {})
  for (const frame of [rink.A, rink.B]) {
    expect(frame.prompt).toContain('Northstar 主场冰球馆')
    expect(frame.prompt).toContain('争球圈')
    expect(frame.prompt).toContain('冰球杆')
    expect(frame.prompt).not.toMatch(/篮球|hsl\(/i)
  }
  const room = draftBlockingFrames(at('冰球馆更衣室', '队长坐在长凳上。'), [], {})
  expect(room.A.prompt).toContain('本场地点：冰球馆更衣室')
  expect(room.A.prompt).not.toContain('争球圈')
  const court = draftBlockingFrames(at('篮球场', '队长站在三分线上。'), [], {})
  expect(court.A.prompt).toContain('篮球场')
  expect(court.A.prompt).not.toContain('冰球')
  const arena = draftBlockingFrames(at('市体育球馆', '双方争球。后卫退到三分线上。'), [], {})
  expect(arena.A.prompt).not.toContain('冰球')
  const legacy = blockingLineArtPrompt('ADRIAN CROSS 青绿色（hsl(152, 70%, 46%)）；裁判用 hsl(63.2, 70%, 34%)。')
  expect(legacy).toContain('ADRIAN CROSS 青绿色；裁判用 深黄色')
  expect(legacy).not.toMatch(/hsl|70%/)
})

it('draws the actual room and people without importing a title, chronology, photo or cutaway into the layout', () => {
  const heading = 'SCENE 01A · 赛前九十分钟'
  const text = [heading, '场景：五年前的球队更衣室 / 夜', '林岚坐在柜前。', '程野站在林岚右侧，与她相距一臂。',
    '合照里，张扬站在冰场中央。', '镜头推近合照的折痕。', '（画面切回：程野惊醒的脸。）', '叶晓站在卧室门口。'].join('\n')
  const room = draftBlockingFrames({ sceneId: '01A', heading, text, episode: '', sourceRevision: '' },
    ['林岚','程野','张扬','叶晓'].map(name => ({ id: name, name })), { 林岚: 'hsl(152, 70%, 46%)', 程野: 'hsl(330, 70%, 59%)' })
  expect(room.A.prompt).toContain('球队更衣室')
  expect(room.A.prompt).toContain('林岚坐在柜前')
  expect(room.A.prompt).toContain('程野站在林岚右侧，与她相距一臂')
  expect(room.A.prompt).toMatch(/林岚 青绿色线.*程野 浅玫红色线/u)
  expect(room.A.prompt).not.toMatch(/五年前|赛前九十分钟|SCENE 01A|合照|折痕|张扬|冰场|卧室|叶晓|惊醒/u)
  expect(room.movement).toBe('')
})

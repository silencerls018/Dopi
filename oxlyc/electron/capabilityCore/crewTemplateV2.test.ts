import { describe, expect, it } from 'vitest'
import { CREW_EDITABLE_SOUND_POLICY, CREW_SOUND_POLICY, CREW_SOUND_POLICY_FIELD } from '../shared/crewSoundPolicy'
import { CREW_INITIAL_STATE_SCOPE } from '../shared/crewPromptPresentation'
import { parseSwsPromptLayout } from '../kanban/swsPromptLayout'
import { validateSubmission, type Shot } from './crewDeliveryContract'
import { composeCrewPrompts, referenceLineV2, type AssetView, type CrewSources } from './crewPromptComposer'
import { resolveCrewUnitContext } from './crewUnitContext'
import { numberCreativePayload } from './crewWorkPayload'

const assets: AssetView[] = [{ id: 'room-art', title: '旧画布名', url: 'https://assets.invalid/archive room.png' }]
function sources(): CrewSources {
  const openings = ['林舟坐在档案室木桌东侧，林舟右手按住蓝色文件夹。', '林舟坐在档案室木桌东侧，蓝色文件夹已合拢。', '林舟站在档案室木桌东侧，蓝色文件夹平放桌面。', '林舟站在档案室北窗前，蓝色文件夹仍平放木桌。']
  return {
    director: { role: 'director', revision: 1, payload: { templateVersion: 2, planVersion: 'P1', parentShotIds: ['D1'], contexts: [{ id: 'archive', title: '档案室对话', air: '无', score: '无配乐', ambience: '通风设备低鸣', positions: '林舟坐着，导演的父镜初始调度依据。', axis: '木桌长边为东西轴，机位位于南侧。', eyelines: '林舟看向周宁时视线朝西。', references: [{ assetId: 'room-art', category: 'scene', description: '夜晚，室内。' }] }], shotBriefs: [{ id: 'D1', contextId: 'archive', summary: '父镜完整计划：取档案后走到北窗，最终离开档案室。' }] } },
    acting: { role: 'acting', revision: 1, payload: { templateVersion: 2, planVersion: 'P1', events: [
      { id: 'E0', parentShotId: 'D1', text: '林舟压低音量说：“请把蓝色文件夹留在这里。”' },
      { id: 'E1', parentShotId: 'D1', text: '林舟合拢蓝色文件夹，指腹离开文件夹封面。' },
      { id: 'E2', parentShotId: 'D1', text: '林舟在木桌东侧站稳，右手垂至身侧。' },
      { id: 'E3', parentShotId: 'D1', text: '林舟停在北窗前，抬眼看向窗外。' },
    ] } },
    cinematography: { role: 'cinematography', revision: 1, payload: { templateVersion: 2, planVersion: 'P1', actingRevision: 1, shots: openings.map((opening, i) => ({ id: `S${i}`, parentShotId: 'D1', eventIds: [`E${i}`], duration: 10, title: ['压住文件夹', '合拢文件夹', '木桌东侧站稳', '北窗前停步'][i], opening, summary: [`林舟要求保留文件夹。`, '林舟合拢蓝色文件夹。', '林舟在木桌东侧站稳。', '林舟在北窗前抬眼。'][i], lens: '50mm，浅景深', focus: '焦点固定在林舟双眼', cameraPosition: '机位位于木桌南侧，平视林舟', framing: '中近景，林舟居中', foreground: '无', midground: '林舟与木桌', background: '档案室灰色文件柜', movement: '无', endFraming: '林舟面部位于画面中央', sound: i === 0 ? '林舟同期发声，通风低鸣持续；无额外拟音。' : '无拟音，通风低鸣持续。', lighting: '北窗柔光照亮林舟面部', lightingChange: '保持' })), groups: [{ id: 'G1', shotIds: ['S0', 'S1'] }, { id: 'G2', shotIds: ['S2', 'S3'] }] } },
    art: { role: 'art', revision: 1, payload: { templateVersion: 2, assets: [{ id: 'room-art', name: '档案室北侧', variant: '', view: '全景', category: 'scene', prompt: '图片生成专用提示词，不应自动作为可见造型。', description: '灰色文件柜沿西墙排列，木桌位于室内中央，北墙开一扇方窗。' }] } },
  }
}
const issues = (all: CrewSources) => { const result = composeCrewPrompts(all, assets); return [...result.issues, ...result.units.flatMap(unit => unit.issues)] }

describe('targeted crew template v2', () => {
  it('exports each continuous node from its physical boundaries, independently of camera changes and old staging', () => {
    const all = sources()
    for (const role of ['director', 'acting', 'cinematography'] as const) all[role]!.payload.continuityVersion = 1
    const dp = all.cinematography!.payload
    const first = {
      scene: '档案室', anchors: [{name: '木桌', location: '窗旁固定的桌子'}],
      characters: [{name: '周宁', appearance: '灰色外套', anchor: '木桌', position: '木桌靠门的一端', posture: '坐姿',
        bodyFacing: '面向窗', faceFacing: '面向窗', gazeTarget: '窗', expression: '皱眉', actionPhase: '手指尚未碰到封面', contact: '背靠椅背'}],
      props: [{name: '蓝色文件夹', anchor: '木桌', position: '桌面中央', state: '摊开'}],
      lighting: '窗光', environment: '百叶窗合拢', sound: '风扇低鸣', dialoguePhase: '开口前',
    }
    const middle = structuredClone(first)
    middle.props[0].state = '合拢，封面向上'
    const last = structuredClone(middle)
    last.characters[0].gazeTarget = '门把手'
    const ends = [first, middle, middle, last]
    dp.shots!.forEach((shot, i) => {
      delete shot.opening
      shot.worldContinuity = { ...(i ? {} : {initial: first}), end: ends[i] }
    })
    dp.shots![2].framing = '反打特写，桌面落在画右'
    const {units, issues} = composeCrewPrompts(all, assets)
    expect([...issues, ...units.flatMap(unit => unit.issues)]).toEqual([])
    expect(units.map(unit => unit.continuity)).toEqual([{}, {previousUnitId: 'G1'}])
    const [previous, next] = units.map(unit => unit.prompt)
    const savedHeading = '第一部分：基础设定与本段起始状态'
    expect(next.split('\n')[0]).toBe('开场接戏')
    const parser = parseSwsPromptLayout(next)!
    expect(parser.layoutVersion).toBe(5)
    expect(next).not.toMatch(/分镜顺场|本段起始状态|状态变化：|第一部分|Shot 01/)
    expect(next.split(CREW_EDITABLE_SOUND_POLICY)).toHaveLength(2)
    expect(parseSwsPromptLayout(next.replace('逐镜拍摄', savedHeading + '\n\n逐镜拍摄'))).toBeNull()
    expect(parseSwsPromptLayout(next.replace('开场接戏', savedHeading))).toBeNull()
    const twoPart = composeCrewPrompts(sources(), assets).units[0].prompt
    expect(twoPart.split('\n')[0]).toBe(savedHeading)
    expect(parseSwsPromptLayout(twoPart)?.layoutVersion).toBe(2)
    expect(parseSwsPromptLayout(twoPart.replace(savedHeading, '开场接戏'))).toBeNull()
    const opening = parser.sections[0].body
    expect(previous.split('收尾接戏')[1].trim()).toBe('- 本段变化：\n蓝色文件夹（状态：合拢，封面向上）')
    expect(opening).toContain('木桌靠门的一端')
    expect(opening).toContain('合拢，封面向上')
    expect(opening).not.toContain('反打')
    expect(next).not.toMatch(/旧版脏数据|父镜初始调度依据|上一镜/)
    expect(parser.timing[0].body).toContain('反打特写')
    expect(parser.timing[0].body).not.toContain('木桌靠门的一端')
    expect(parser.timing[1].body).not.toContain('视线：门把手')
    expect(parser.sections.at(-1)?.body).toContain('视线：门把手')
    expect(parseSwsPromptLayout(next.replace('收尾接戏',''))).toBeNull()
    // An intermediate cut carries changed facts, including those outside the new frame.
    dp.shots![2].worldContinuity!.end = last
    const changed = parseSwsPromptLayout(composeCrewPrompts(all, assets).units[1].prompt)!
    expect(changed.timing[0].body).toContain('接戏：周宁（视线：门把手）')
    expect(changed.timing[0].body).not.toContain('实际位置：木桌靠门的一端')
    dp.shots![2].worldContinuity!.end = middle
    dp.groups![1].initialState = '旧版脏数据'
    const dirty = composeCrewPrompts(all, assets).units[1]
    expect(dirty.issues.some(issue => issue.path.endsWith('.initialState'))).toBe(true)
    expect(dirty.prompt).toBe(next)
    delete dp.groups![1].initialState
    const reset = dp.shots![2].worldContinuity!
    reset.initial = middle
    reset.transition = {kind:'timeJump',basis:'次日复返'}
    expect(composeCrewPrompts(all, assets).units[1].continuity).toEqual({})
    dp.shots![3].worldContinuity!.initial = first
    dp.shots![3].worldContinuity!.transition = {kind:'timeJump',basis:'次周复返'}
    const afterJump = parseSwsPromptLayout(composeCrewPrompts(all, assets).units[1].prompt)!
    expect(afterJump.timing[1].body).toContain('- 转场：时间跳转，次周复返')
    expect(afterJump.timing[1].body).toContain('实际位置：木桌靠门的一端')
    expect(afterJump.sections.at(-1)?.body).toContain('合拢，封面向上')
    dp.shots![3].worldContinuity!.end = first
    expect(parseSwsPromptLayout(composeCrewPrompts(all, assets).units[1].prompt)?.sections.at(-1)?.body).toBe('- 本段变化：无')
    const ref = { name: '周宁', category: 'character' as const, description: '灰色外套。' }
    all.director!.payload.contexts![0].references.push(ref)
    let withCard = composeCrewPrompts(all, assets).units[1].prompt
    expect(withCard.split('灰色外套')).toHaveLength(2)
    expect(withCard).toContain('- @周宁：灰色外套。')
    const changedCoat = structuredClone(first)
    changedCoat.characters[0].appearance = '脱去灰外套，露出红毛衣'
    dp.shots![3].worldContinuity!.end = changedCoat
    withCard = composeCrewPrompts(all, assets).units[1].prompt
    expect(withCard.split('收尾接戏')[1]).toContain('外观：脱去灰外套，露出红毛衣')
    ref.description = '深蓝工作服'
    expect(composeCrewPrompts(all, assets).units[1].prompt.split('素材与声音规则')[0]).toContain('外观：灰色外套')
  })
  it('prints a single readable name and preserves the asset link and other mentions', () => {
    const ref = { name: '盒(A+B)', assetId: 'box', category: 'prop' as const, description: '@盒(A+B) 盒(A+B)：盒(A+B)：由@周宁拿着' }
    const art = [{ id: 'box', name: ref.name, category: ref.category, variant: '', view: '正面', prompt: '木盒正面', description: '盒(A+B)：木纹' }]
    expect(referenceLineV2(ref, [], art, true)).toBe('- @盒(A+B)：木纹；由@周宁拿着')
    expect(referenceLineV2(ref, [{ id: 'box', title: '资产', url: 'file:///a b.png' }], art, true)).toBe('- @[asset:file%3A%2F%2F%2Fa%20b.png] 盒(A+B)：木纹；由@周宁拿着')
  })
  it('keeps offscreen starting states per group without rewriting close-up openings or creative fields', () => {
    const all = sources()
    const shots = all.cinematography!.payload.shots!
    const groups = all.cinematography!.payload.groups!
    // Regression: a close-up at a clip boundary must not erase other actors.
    shots[0].opening = '林舟的脸朝木桌对面的周宁，眼睛看周宁。'
    shots[2].opening = '林舟已转脸看向门边的陈宁，身体仍面向木桌。'
    groups[0].initialState = '林舟坐在木桌靠窗一端，身体、脸和视线均朝周宁；周宁坐在木桌对面，陈宁尚在门外。'
    groups[1].initialState = '林舟站在木桌靠窗一端，身体面向木桌，脸和视线转向门边的陈宁；周宁仍坐在木桌对面，处于首镜画外；陈宁已进门站定。'
    const before = structuredClone(all)
    const result = composeCrewPrompts(all, assets)
    expect([...result.issues, ...result.units.flatMap(unit => unit.issues)]).toEqual([])
    for (const [i, unit] of result.units.entries()) {
      const global = unit.prompt.split('第二部分：逐镜描述')[0]
      expect(global).toContain(`Initial Positions & State：${groups[i].initialState}`)
      expect(global).not.toContain(groups[1 - i].initialState)
      expect(global).not.toContain(all.director!.payload.contexts![0].positions)
      for (const shot of shots.filter(shot => groups[i].shotIds.includes(shot.id))) {
        for (const key of ['opening', 'cameraPosition', 'framing', 'foreground', 'midground', 'background', 'movement', 'lens', 'focus', 'endFraming'] as const) {
          expect(unit.prompt.split('第二部分：逐镜描述')[1]).toContain(shot[key])
        }
      }
    }
    for (const event of all.acting!.payload.events!) {
      expect(result.units.map(unit => unit.prompt).join('\n').split(event.text)).toHaveLength(2)
    }
    expect(all).toEqual(before)
  })
  it('preserves group state through technical numbering and supports an unchanged legacy group alongside it', () => {
    const all = sources()
    const initialState = '林舟面朝木桌对面的周宁；周宁坐在木桌靠门一端，处于首镜画外。'
    const draft = { ...all.cinematography!.payload, groups: [
      { shotIndexes: [1, 2], initialState }, { shotIndexes: [3, 4] },
    ] }
    const before = structuredClone(draft)
    all.cinematography!.payload = numberCreativePayload(draft, 'cinematography', all)
    expect(all.cinematography!.payload.groups![0].initialState).toBe(initialState)
    expect(validateSubmission(all.cinematography)).toEqual([])
    const result = composeCrewPrompts(all, assets)
    expect(result.units[0].prompt).toContain(`Initial Positions & State：${initialState}`)
    expect(result.units[1].prompt).toContain(`Initial Positions & State：${all.cinematography!.payload.shots![2].opening}`)
    expect(draft).toEqual(before)
  })
  it.each(['', '   ', '保持', '同上一组', null, 42])('rejects an explicit unusable group state %j without falling back silently', value => {
    const all = sources()
    Object.assign(all.cinematography!.payload.groups![0], { initialState: value })
    expect(validateSubmission(all.cinematography).some(issue => issue.path === 'payload.groups[0].initialState')).toBe(true)
  })
  it('applies the existing no-repeated-dialogue rule to authored group states', () => {
    const all = sources()
    all.cinematography!.payload.groups![0].initialState = '林舟说：“请把蓝色文件夹留在这里。”'
    expect(issues(all).some(issue => issue.path === 'cinematography.groups.G1.initialState')).toBe(true)
    expect(all.cinematography!.payload.groups![0].initialState).toContain('请把蓝色文件夹留在这里。')
  })
  it('groups the opening camera first and keeps creative prose intact across action, movement, focus and ending', () => {
    const all = sources()
    const shot = all.cinematography!.payload.shots![0]
    Object.assign(shot, { lens: '长焦', cameraPosition: '在林舟侧后方，腰部高度，朝木桌平视。',
      framing: '周宁面部特写，画面右侧；林舟腰部位于左缘。',
      movement: '周宁抬眼时向右横移，收束在周宁面部；全程不变焦。',
      focus: '起初蓝色文件夹清晰；周宁抬眼时缓慢转焦到周宁双眼，文件夹转虚。',
      endFraming: '周宁面部位于画右，林舟腰部在左缘；蓝色文件夹仍被林舟右手按住。' })
    const before = JSON.stringify(all)
    const prompt = composeCrewPrompts(all, assets).units[0].prompt
    const layout = parseSwsPromptLayout(prompt)!
    expect(layout).not.toBeNull()
    const body = layout.timing[0].body
    const opening = body.split('- 动作与表演 /')[0]
    expect(opening.split('\n')[2]).toBe(`  - 机位与角度：${shot.cameraPosition}`)
    for (const field of ['cameraPosition', 'framing', 'movement', 'focus', 'endFraming'] as const) {
      expect(body.split(shot[field]!)).toHaveLength(2)
    }
    expect(opening).toContain(`中间层 / Middle Ground：${shot.midground}`)
    expect(body).toContain(`镜头类型：${shot.lens}`)
    expect(body).toContain(all.acting!.payload.events![0].text)
    expect(body.indexOf('动作与表演 /')).toBeLessThan(body.indexOf('运镜与焦点 /'))
    expect(body.indexOf('焦点调度：')).toBeLessThan(body.indexOf('落幅画面 /'))
    const global = prompt.split('第二部分：逐镜描述')[0]
    expect(global).toContain(shot.opening)
    expect(global).toContain(CREW_INITIAL_STATE_SCOPE)
    expect(global).not.toContain(shot.cameraPosition)
    expect(global).not.toContain(shot.framing)
    expect(JSON.stringify(all)).toBe(before)
    expect(parseSwsPromptLayout(prompt.replace(`    - 中间层 / Middle Ground：${shot.midground}`, '    - 中间层 / Middle Ground：'))).toBeNull()
    expect(parseSwsPromptLayout(prompt.replace(`  - 焦点调度：${shot.focus}\n`, ''))).toBeNull()
  })
  it.each([
    ['body detail', '可选：用林舟指腹离开文件夹封面的局部特写承接犹豫，其他动作连续推进。'],
    ['environment cutaway', '可选：若场景已有风吹落叶，可用树叶散开的客观画面呼应人物孤独，人物呼吸画外继续。'],
  ])('preserves %s advice without turning it into required action or an automatic shot', (_kind, visualSuggestion) => {
    const all = sources()
    all.acting!.payload.events![1].visualSuggestion = visualSuggestion
    const before = structuredClone(all.acting!.payload.events)
    all.acting!.payload = JSON.parse(JSON.stringify(numberCreativePayload(all.acting!.payload as Record<string, unknown>, 'acting', all)))
    expect(all.acting!.payload.events).toEqual(before)
    expect(validateSubmission(all.acting)).toEqual([])
    expect(issues(all)).toEqual([])
    const result = composeCrewPrompts(all, assets)
    expect(result.units.map(unit => unit.duration)).toEqual([20, 20])
    const prompt = result.units.map(unit => unit.prompt).join('\n')
    expect(prompt).not.toContain(visualSuggestion)
    expect(prompt).not.toContain('visualSuggestion')
    expect(prompt).toContain(before![1].text)
  })
  it('keeps optional reaction advice available without requiring coverage or inserting it into the prompt', () => {
    const all = sources()
    const reactionSuggestion = '可选：周宁听到林舟要求保留文件夹时，视线转向文件夹，指尖收拢；建议手部特写，原声音继续，可不采用。'
    all.acting!.payload.events![0].reactionSuggestion = reactionSuggestion
    const before = structuredClone(all.acting!.payload.events)
    all.acting!.payload = JSON.parse(JSON.stringify(numberCreativePayload(all.acting!.payload as Record<string, unknown>, 'acting', all)))
    expect(all.acting!.payload.events).toEqual(before)
    expect(validateSubmission(all.acting)).toEqual([])
    expect(issues(all)).toEqual([])
    const result = composeCrewPrompts(all, assets)
    expect(result.units.map(unit => unit.duration)).toEqual([20, 20])
    for (const unit of result.units) {
      expect(unit.prompt).not.toContain(reactionSuggestion)
      expect(unit.prompt).not.toContain('reactionSuggestion')
      expect(unit.prompt).not.toContain('指尖收拢')
    }
  })
  it('retains internal performance estimates without rendering them or replacing photography timing', () => {
    const all = sources()
    const originalText = all.acting!.payload.events![0].text
    const timingBasis = '文本估算：按实际台词和必要停顿核算，动作与说话同时发生。'
    all.acting!.payload.events![0] = { ...all.acting!.payload.events![0], estSeconds: 3, timingBasis }
    const numbered = numberCreativePayload(all.acting!.payload as Record<string, unknown>, 'acting', all)
    all.acting!.payload = JSON.parse(JSON.stringify(numbered))
    expect(all.acting!.payload.events![0]).toMatchObject({ text: originalText, estSeconds: 3, timingBasis })
    expect(validateSubmission(all.acting)).toEqual([])
    const result = composeCrewPrompts(all, assets)
    expect(issues(all)).toEqual([])
    expect(result.units.map(unit => unit.duration)).toEqual([20, 20])
    expect(result.units[0].prompt).toContain(originalText)
    expect(result.units[0].prompt).toContain('0s–10s（10秒）')
    for (const unit of result.units) {
      expect(unit.prompt).not.toContain(timingBasis)
      expect(unit.prompt).not.toContain('estSeconds')
      expect(unit.prompt).not.toContain('timingBasis')
    }
  })
  it('assembles independent groups with current opening and shot-local summaries without mutating authored sources', () => {
    const all = sources(), before = JSON.stringify(all)
    for (const submission of Object.values(all)) expect(validateSubmission(submission)).toEqual([])
    const result = composeCrewPrompts(all, assets)
    expect(issues(all)).toEqual([])
    expect(result.units.map(unit => unit.duration)).toEqual([20, 20])
    for (const unit of result.units) {
      expect(parseSwsPromptLayout(unit.prompt)?.layoutVersion).toBe(2)
      expect(unit.prompt).toContain('0s–10s（10秒）')
      expect(unit.prompt).not.toContain('父镜完整计划')
      expect(unit.prompt).not.toContain('最终离开档案室')
      expect(unit.prompt).not.toContain('Opening State')
      expect(unit.prompt).not.toContain('@首帧图片')
      expect(unit.prompt).not.toContain('首帧素材')
      expect(unit.prompt).not.toContain('undefined')
    }
    expect(result.units[0].prompt).not.toContain('林舟在北窗前抬眼。')
    expect(result.units[1].prompt).not.toContain('林舟要求保留文件夹。')
    expect(result.units[1].prompt).not.toContain('林舟坐着')
    expect(result.units[1].prompt).toContain(`Initial Positions & State：${all.cinematography!.payload.shots![2].opening}`)
    for (const shot of all.cinematography!.payload.shots!) expect(result.units.map(unit => unit.prompt).join('\n')).toContain(`起始状态：${shot.opening}`)
    const context = resolveCrewUnitContext(all.director!.payload, all.cinematography!.payload.groups![1], all.cinematography!.payload.shots!, [])!
    expect(context.positions).toContain('导演的父镜初始调度依据')
    expect(context.axis).toBe(all.director!.payload.contexts![0].axis)
    expect(JSON.stringify(all)).toBe(before)
  })
  it('fixes the global sound policy while preserving dialogue, shot sound, no-change choices and original submissions', () => {
    const all = sources()
    all.director!.payload.contexts![0].score = '低音弦乐在林舟停步时进入。'
    all.cinematography!.payload.shots![1].sound = '文件夹合拢时发出纸张摩擦声，落一次短促低频重音并迅速衰减。'
    const before = JSON.stringify(all)
    const prompts = composeCrewPrompts(all, assets).units.map(unit => unit.prompt)
    expect(prompts.join('\n').split('请把蓝色文件夹留在这里。')).toHaveLength(2)
    for (const prompt of prompts) {
      expect(prompt.split(CREW_SOUND_POLICY)).toHaveLength(2)
      expect(prompt).toContain(`${CREW_SOUND_POLICY_FIELD}：${CREW_SOUND_POLICY}`)
      expect(prompt).not.toContain('低音弦乐')
      expect(prompt).not.toContain('配乐 / Score')
    }
    expect(prompts.join('\n')).toContain(all.cinematography!.payload.shots![1].sound)
    expect(JSON.stringify(all)).toBe(before)
    expect(prompts[0]).not.toContain('前景安排与空间层次')
    expect(prompts[0]).not.toContain('场景元素与环境活动')
    expect(prompts[0]).not.toContain('手持')
    expect(prompts[0]).toContain('摄影机运动与变焦：无')
    expect(prompts[0]).toContain('光影变化：保持')
    expect(prompts[0].split('林舟同期发声，通风低鸣持续；无额外拟音。')).toHaveLength(2)
    expect(prompts[0].split('第二部分：逐镜描述')[0]).not.toContain('林舟同期发声')
  })
  it('uses visible art descriptions and actual names while preserving one real asset binding per group', () => {
    const all = sources()
    all.director!.payload.contexts![0].references[0].mode = 'first_frame'
    for (const unit of composeCrewPrompts(all, assets).units) {
      expect(unit.prompt).toContain('] 档案室北侧：')
      expect(unit.prompt).toContain(all.art!.payload.assets![0].description)
      expect(unit.prompt).not.toContain('图片生成专用提示词')
      expect(unit.prompt).toContain('夜晚，室内。')
      expect(unit.prompt.split(`@[asset:${encodeURIComponent(assets[0].url!)}]`)).toHaveLength(2)
      expect(unit.prompt.split('首帧素材：档案室北侧（已绑定）')).toHaveLength(2)
      expect(unit.prompt.split('镜头02 / Shot 02')[1]).not.toContain('首帧素材')
      expect(parseSwsPromptLayout(unit.prompt)?.layoutVersion).toBe(2)
    }
    for (const unit of composeCrewPrompts(all, [{ id: 'room-art', title: '档案室北侧' }]).units) {
      expect(unit.prompt).toContain('- @档案室北侧 档案室北侧：')
      expect(unit.prompt).not.toContain('首帧素材')
      expect(unit.prompt).not.toContain('@首帧图片')
      expect(parseSwsPromptLayout(unit.prompt)?.layoutVersion).toBe(2)
    }
    all.director!.payload.contexts![0].references[0].description = all.art!.payload.assets![0].description!
    for (const unit of composeCrewPrompts(all, assets).units) expect(unit.prompt.split(all.art!.payload.assets![0].description!)).toHaveLength(2)
  })
  it('uses named references without requiring an art delivery, and keeps their descriptions', () => {
    const all = sources()
    delete all.art
    all.director!.payload.contexts![0].references = [
      { name: '城头帅帐', category: 'scene', description: '帐内后侧一张宽大帅案。' },
      { name: '青龙', category: 'character', description: '三十岁，身穿深色衣袍。' },
      { name: '青龙偃月刀', category: 'prop', description: '长柄月牙刀刃。' },
    ]
    expect(validateSubmission(all.director)).toEqual([])
    const result = composeCrewPrompts(all)
    expect([...result.issues, ...result.units.flatMap(unit => unit.issues)]).toEqual([])
    expect(result.units[0].prompt).toContain('- @青龙 青龙：三十岁，身穿深色衣袍。')
    expect(result.units[0].prompt).toContain('- @青龙偃月刀 青龙偃月刀：长柄月牙刀刃。')
    expect(result.units[0].prompt).not.toContain('文字设定')
    expect(result.units[0].references.every(ref => !ref.assetId)).toBe(true)
  })
  it('requires an explicit name in new unbound references, without guessing it from a description', () => {
    const all = sources()
    all.director!.payload.contexts![0].references = [{ category: 'scene', description: '城头帅帐：宽大帅案。' }]
    expect(validateSubmission(all.director).some(issue => issue.path.endsWith('.name'))).toBe(true)
    const old = structuredClone(all.director!)
    delete old.payload.templateVersion
    expect(validateSubmission(old).some(issue => issue.path.endsWith('.name'))).toBe(false)
  })
  it('binds art by the exact shared name and reports missing or mismatched required assets', () => {
    const all = sources()
    all.director!.payload.contexts![0].references = [{ name: '档案室北侧', assetRequired: true, category: 'scene', description: '夜晚，室内。' }]
    expect(issues(all)).toEqual([])
    expect(composeCrewPrompts(all, assets).units[0].references[0].assetId).toBe('room-art')
    all.art!.payload.assets![0].name = '档案室北侧场景图'
    expect(issues(all).some(issue => issue.message.includes('同名资产 @档案室北侧'))).toBe(true)
    all.director!.payload.contexts![0].references[0].assetId = 'room-art'
    expect(issues(all).some(issue => issue.message.includes('名称或类别不一致'))).toBe(true)
  })
  it('rejects ambiguous names and preserves asset identity when only the view changes', () => {
    const all = sources()
    const ref = { name: '档案室', category: 'scene' as const, description: '灰墙。' }
    all.director!.payload.contexts![0].references = [ref, { ...ref, category: 'character' }]
    expect(validateSubmission(all.director).some(issue => issue.path.endsWith('.name'))).toBe(true)
    const previous = all.art!.payload.assets![0]
    const next = numberCreativePayload({ assets: [{ ...previous, id: undefined, view: '三视图' }] }, 'art', all)
    expect(next.assets![0].id).toBe(previous.id)
    all.art!.payload.assets!.push({ ...previous, id: 'duplicate' })
    expect(validateSubmission(all.art).some(issue => issue.message.includes('名称重复'))).toBe(true)
  })
  it('allows spaces within an actual name but rejects names that collide in smart linking', () => {
    const all = sources()
    all.director!.payload.contexts![0].references = [{ name: 'Command Tent', category: 'scene', description: 'Canvas roof.' }]
    expect(validateSubmission(all.director)).toEqual([])
    all.director!.payload.contexts![0].references.push({ name: 'command tent', category: 'prop', description: 'A different object.' })
    expect(validateSubmission(all.director).some(issue => issue.path.endsWith('.name'))).toBe(true)
  })
  it('reports missing visible design and multiple hard-frame assignments without inventing descriptions', () => {
    const all = sources()
    delete all.art!.payload.assets![0].description
    expect(validateSubmission(all.art).some(issue => issue.path === 'payload.assets[0].description')).toBe(true)
    expect(issues(all).some(issue => issue.path === 'art.assets.room-art.description')).toBe(true)
    all.director!.payload.contexts![0].references = [{ category: 'scene', description: '档案室', mode: 'first_frame' }, { category: 'character', description: '林舟', mode: 'first_frame' }]
    expect(issues(all).some(issue => issue.path === 'units.G1.references')).toBe(true)
    for (const ref of all.director!.payload.contexts![0].references) ref.mode = 'last_frame'
    expect(issues(all).some(issue => issue.path === 'units.G1.references' && issue.message.includes('尾帧'))).toBe(true)
  })
  it.each(['title', 'focus', 'cameraPosition', 'opening', 'summary'] as const)('requires v2 photography %s but keeps legacy field compatibility', key => {
    const all = sources(), dp = all.cinematography!
    delete dp.payload.shots![0][key]
    expect(validateSubmission(dp).some(issue => issue.path === `payload.shots[0].${key}`)).toBe(true)
    delete dp.payload.templateVersion
    expect(validateSubmission(dp)).toEqual([])
  })
  it('requires both v2 director context collections but not a free score choice, while preserving legacy unit input', () => {
    const original = sources().director!
    for (const key of ['contexts', 'shotBriefs'] as const) {
      const director = structuredClone(original)
      delete director.payload[key]
      expect(validateSubmission(director).some(issue => issue.path === `payload.${key}`)).toBe(true)
    }
    const director = structuredClone(original), context = director.payload.contexts![0]
    delete context.score
    expect(validateSubmission(director).some(issue => issue.path === 'payload.contexts[0].score')).toBe(false)
    const all = sources()
    delete all.director!.payload.contexts![0].score
    expect(composeCrewPrompts(all, assets).units.every(unit => unit.prompt.includes(CREW_SOUND_POLICY))).toBe(true)
    director.payload.units = [{ ...context, id: 'G1', summary: '林舟合拢文件夹。', activity: '无', foreground: '无' }]
    delete director.payload.contexts; delete director.payload.shotBriefs
    expect(validateSubmission(director).some(issue => issue.path === 'payload.contexts')).toBe(true)
    delete director.payload.templateVersion
    expect(validateSubmission(director)).toEqual([])
  })
  it('keeps old generated format and first-frame placeholder unchanged and rejects version mixing', () => {
    const all = sources()
    delete all.cinematography!.payload.templateVersion
    expect(issues(all).some(issue => issue.path === 'cinematography.templateVersion')).toBe(true)
    for (const submission of Object.values(all)) delete submission.payload.templateVersion
    const context = all.director!.payload.contexts![0]
    context.activity = '无'; context.foreground = '无'
    for (const shot of all.cinematography!.payload.shots!) for (const key of ['title', 'focus', 'cameraPosition', 'opening', 'summary'] as const) delete shot[key]
    delete all.art!.payload.assets![0].description
    for (const submission of Object.values(all)) expect(validateSubmission(submission)).toEqual([])
    expect(issues(all)).toEqual([])
    for (const unit of composeCrewPrompts(all, assets).units) {
      expect(parseSwsPromptLayout(unit.prompt)?.layoutVersion).toBe(1)
      expect(unit.prompt).toContain('剧情概述 / Scene Summary')
      expect(unit.prompt).toContain('父镜完整计划')
      expect(unit.prompt.split('画面起幅首帧参考@首帧图片')).toHaveLength(2)
      expect(unit.prompt).not.toContain('第一部分')
    }
  })
  it.each(['上一镜中林舟站在木桌旁。', '下一镜林舟走向北窗。', '上一组林舟坐下。'])('flags explicit cross-shot reference %s without changing authored text', value => {
    const all = sources()
    all.cinematography!.payload.shots![0].opening = value
    all.acting!.payload.events![0].text = value
    expect(validateSubmission(all.cinematography).some(issue => issue.path === 'payload.shots[0].opening')).toBe(true)
    expect(validateSubmission(all.acting).some(issue => issue.path === 'payload.events[0].text')).toBe(true)
    expect(all.acting!.payload.events![0].text).toBe(value)
    all.acting!.payload.events![0].text = `林舟说：“他在${value}”`
    expect(validateSubmission(all.acting)).toEqual([])
  })
  it('allows no-change choices except where a full starting spatial state is required', () => {
    const all = sources(), shot = all.cinematography!.payload.shots![0]
    for (const key of ['focus', 'lens', 'framing', 'foreground', 'midground', 'background', 'endFraming', 'lightingChange', 'sound', 'movement'] as const) shot[key] = '保持'
    expect(validateSubmission(all.cinematography)).toEqual([])
    shot.opening = '保持'
    expect(validateSubmission(all.cinematography).some(issue => issue.path === 'payload.shots[0].opening')).toBe(true)
    shot.opening = '无'
    expect(validateSubmission(all.cinematography)).toEqual([])
  })
  it.each(['sound', 'summary', 'title', 'opening', 'lens'] as (keyof Shot)[])('rejects exact known dialogue in photography %s and preserves the original', key => {
    const all = sources(), value = '请把蓝色文件夹留在这里。'
    Object.assign(all.cinematography!.payload.shots![0], { [key]: value })
    expect(issues(all).some(issue => issue.path === `cinematography.shots.S0.${key}`)).toBe(true)
    expect(all.cinematography!.payload.shots![0][key]).toBe(value)
  })
  it('does not mistake short dialogue substrings or quoted object labels for repeated speech', () => {
    const all = sources()
    all.acting!.payload.events![0].text = '林舟说：“好”。周宁回答：“无”。林舟看向印有“档案保存”的标签。'
    all.cinematography!.payload.shots![0].sound = '保持良好的通风低鸣，无拟音。档案保存标签轻响。'
    expect(issues(all)).toEqual([])
    all.cinematography!.payload.shots![0].sound = '周宁回答：“无”。'
    expect(issues(all).some(issue => issue.path === 'cinematography.shots.S0.sound')).toBe(true)
    all.cinematography!.payload.shots![0].sound = '林舟说：好。'
    expect(issues(all).some(issue => issue.path === 'cinematography.shots.S0.sound')).toBe(true)
  })
  it('also detects exact dialogue copied into emitted global sound or stable reference prose', () => {
    const all = sources()
    all.director!.payload.contexts![0].ambience = '请把蓝色文件夹留在这里。'
    all.art!.payload.assets![0].description = '请把蓝色文件夹留在这里。'
    expect(issues(all).some(issue => issue.path === 'units.G1.ambience')).toBe(true)
    expect(issues(all).some(issue => issue.path === 'units.G1.references[0].description')).toBe(true)
  })
})

import { validateIndependentText, withoutQuotedText } from './crewIndependentText'
export { validateIndependentText } from './crewIndependentText'
import { validatePerformanceTimeline, type PerformanceTiming } from './crewPerformanceTimeline'
import { resolveWorldContinuity, type WorldContinuity } from './crewWorldContinuity'
import { validateSpatialContinuity, type SpatialContinuity } from './crewSpatialContinuity'
import { checkShotRhythm, crewShotRhythmGuide, type ContinuousTake } from './crewShotRhythm'

/** App-owned delivery format. Creative fields remain authored text. */
export const CREW_ROLES = ['director', 'acting', 'cinematography', 'art'] as const
export type CrewRole = typeof CREW_ROLES[number]
export type Asset = { id: string; name: string; variant: string; view: string; category: 'scene' | 'character' | 'prop'; prompt: string; promptEn?: string; description?: string; modelKey?: string }
export type Reference = { name?: string; assetRequired?: boolean; assetId?: string; category: 'scene' | 'character' | 'prop'; description: string; mode?: 'reference' | 'first_frame' | 'last_frame' }
export type Context = { id: string; title: string; summary: string; air: string; activity?: string; foreground?: string; ambience: string; score?: string; opening?: string; positions: string; axis: string; eyelines: string; references: Reference[] }
export const CREW_MAX_UNIT_SECONDS = 30
export type SceneContext = Omit<Context, 'summary' | 'opening'>
/** Authored before cinematography; ids belong to the director, never to output groups. */
export type ShotBrief = { id: string; contextId: string; summary: string; positions?: string; axis?: string; eyelines?: string; references?: Reference[] }
/** Estimates and optional shot suggestions are internal metadata, never generated performance prose. */
export type Performance = { id: string; parentShotId: string; text: string; estSeconds?: number; timingBasis?: string; reactionSuggestion?: string; visualSuggestion?: string; continuityGroup?: string }
export type Shot = { id: string; parentShotId: string; eventIds: string[]; duration: number; continuousTake?: ContinuousTake; title?: string; focus?: string; cameraPosition?: string; opening?: string; summary?: string; lens: string; framing: string; foreground: string; midground: string; background: string; movement: string; endFraming: string; sound: string; lighting: string; lightingChange: string; spatialContinuity?: SpatialContinuity; worldContinuity?: WorldContinuity; environmentOnly?: boolean }
export type Unit = { id: string; shotIds: string[]; initialState?: string; modelKey?: string; splitReason?: string; performanceTimeline?: PerformanceTiming[] }
export type CrewPayload = { templateVersion?: 2; coverageVersion?: 1; continuityVersion?: 1; handoff?: import('./crewHandoff').DirectorHandoff; planVersion?: string; parentShotIds?: string[]; contexts?: SceneContext[]; shotBriefs?: ShotBrief[]; units?: Context[]; events?: Performance[]; actingRevision?: number; shots?: Shot[]; groups?: Unit[]; assets?: Asset[] }
export type Submission = { role: CrewRole; revision: number; payload: CrewPayload }
export type Issue = { path: string; message: string }
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim()
const categories = ['scene', 'character', 'prop']
// Smart linking groups titles by this normalized identity.
const nameKey = (name: string) => name.normalize('NFKC').trim().toLocaleLowerCase()
const referenceName = (name: unknown): name is string => text(name) && name.trim() === name && !/[@\r\n：:]/u.test(name.normalize('NFKC'))

export function validateSubmission(value: unknown): Issue[] {
  return submissionIssues(value, false)
}

/** A saved work-in-progress checks exactly the same shots as a final submission.
 * The group timelines are authored once after the last batch. */
export function validateShotDraft(payload: CrewPayload): Issue[] {
  return submissionIssues({ role: 'cinematography', revision: 1, payload }, true)
}

function submissionIssues(value: unknown, shotsOnly: boolean): Issue[] {
  const issues: Issue[] = []
  const fail = (path: string, message: string) => issues.push({ path, message })
  if (!record(value)) return [{ path: 'submission', message: '提交必须是对象' }]
  if (!CREW_ROLES.includes(value.role as CrewRole)) fail('role', '选择 director / acting / cinematography / art')
  if (!Number.isSafeInteger(value.revision) || Number(value.revision) < 1) fail('revision', '修订号须为正整数')
  if (!record(value.payload)) return [...issues, { path: 'payload', message: '缺少岗位字段对象' }]
  const p = value.payload
  if (p.templateVersion !== undefined && p.templateVersion !== 2) fail('payload.templateVersion', '新模板使用 templateVersion: 2；历史提交保留无版本格式')
  if (p.coverageVersion !== undefined && (p.coverageVersion !== 1 || p.templateVersion !== 2)) fail('payload.coverageVersion', '声画与空间对照使用 coverageVersion: 1 和 templateVersion: 2；历史制作不自动升级')
  if (p.continuityVersion !== undefined && (p.continuityVersion !== 1 || p.coverageVersion !== 1)) fail('payload.continuityVersion', '逐镜现场状态使用 continuityVersion: 1 和 coverageVersion: 1')
  const chained = p.continuityVersion === 1
  const v2 = p.templateVersion === 2
  if (p.handoff !== undefined) {
    const h = p.handoff
    if (value.role !== 'director' || !record(h) || !text(h.synopsis) || !text(h.notes) || !record(h.source) || !text(h.source.path)) fail('payload.handoff', '导演交接资料须包含 synopsis、完整 notes 及本场 source.path')
  }
  const requiredText = (r: Record<string, unknown>, keys: string[], base: string) => {
    for (const key of keys) if (!text(r[key])) fail(`${base}.${key}`, '缺少非空正文或标识')
  }
  const strings = (v: unknown, base: string, allowEmpty = false) => {
    if (!Array.isArray(v) || (!allowEmpty && !v.length) || v.some(x => !text(x)) || new Set(v).size !== v.length) fail(base, '须为不重复的标识数组')
  }
  const rows = (v: unknown, base: string, check: (r: Record<string, unknown>, b: string) => void, allowEmpty = false) => {
    if (!Array.isArray(v) || (!allowEmpty && !v.length)) { fail(base, '缺少非空列表'); return }
    const ids = new Set<unknown>()
    v.forEach((r, i) => {
      const b = `${base}[${i}]`
      if (!record(r)) { fail(b, '须为字段对象'); return }
      requiredText(r, ['id'], b)
      if (ids.has(r.id)) fail(`${b}.id`, '编号重复')
      ids.add(r.id); check(r, b)
    })
  }
  if (value.role !== 'art') requiredText(p, ['planVersion'], 'payload')
  if (value.role === 'director') {
    strings(p.parentShotIds, 'payload.parentShotIds')
    const scoped = p.contexts !== undefined || p.shotBriefs !== undefined
    if (v2 && !scoped) fail('payload.contexts', '新模板首次交付须提供 contexts 和 shotBriefs；旧 units 只用于历史格式')
    if (scoped && p.units !== undefined) fail('payload.units', '新流程使用 contexts 和 shotBriefs，不能混入按最终分组编写的旧 units')
    const namedIdentities = new Map<string, { name: string; category: unknown; assetId?: string }>()
    const references = (r: Record<string, unknown>, b: string) => {
      if (!Array.isArray(r.references) || !r.references.length) { fail(`${b}.references`, '须包含场景设定及实际需要的素材'); return }
      let scene = false
      const refs = new Set<string>()
      const names = new Set<string>()
      r.references.forEach((ref, i) => {
        const at = `${b}.references[${i}]`
        if (!record(ref)) { fail(at, '须为引用对象'); return }
        requiredText(ref, ['description'], at)
        if (v2 && !text(ref.name) && !text(ref.assetId)) fail(at + '.name', '填写独立名称，如青龙；程序输出 @青龙 青龙：描述。历史资产编号仍可沿用')
        if (ref.name !== undefined && !referenceName(ref.name)) fail(at + '.name', '名称须为完整名称，不含@、换行或冒号，不带首尾空白；具体描述单独填写')
        if (text(ref.name)) {
          const key = nameKey(ref.name)
          if (names.has(key)) fail(at + '.name', '同一参考清单名称重复；不同对象或变体须由导演使用不同名称')
          names.add(key)
          const identity = namedIdentities.get(key)
          if (identity && (identity.name !== ref.name || identity.category !== ref.category || (identity.assetId && text(ref.assetId) && identity.assetId !== ref.assetId))) fail(at + '.name', '同一名称不能指向不同类别或资产编号，也不能仅靠大小写或全半角区分')
          namedIdentities.set(key, { name: ref.name, category: ref.category, assetId: text(ref.assetId) ? ref.assetId : identity?.assetId })
        }
        if (ref.assetRequired !== undefined && typeof ref.assetRequired !== 'boolean') fail(at + '.assetRequired', '需要美术交付此资产时为true；不需要时省略或false')
        if (ref.assetRequired === true && !text(ref.name)) fail(at + '.name', '需要美术配合的条目必须明确共同名称')
        if (v2) validateIndependentText(ref.description, `${at}.description`, issues)
        if (!categories.includes(String(ref.category))) fail(at + '.category', '须为 scene / character / prop')
        if (ref.category === 'scene') scene = true
        if (ref.assetId !== undefined && !text(ref.assetId)) fail(at + '.assetId', '资产编号不可为空，文字设定请省略此字段')
        if (text(ref.assetId)) {
          if (refs.has(ref.assetId)) fail(at + '.assetId', '同一单元资产重复')
          refs.add(ref.assetId)
        }
        if (ref.mode !== undefined && !['reference', 'first_frame', 'last_frame'].includes(String(ref.mode))) fail(at + '.mode', '参考用途无效')
      })
      if (!scene) fail(`${b}.references`, '缺少场景素材或文字设定')
    }
    rows(scoped ? p.contexts : p.units, scoped ? 'payload.contexts' : 'payload.units', (r, b) => {
      requiredText(r, ['title', 'air', 'ambience', 'positions', 'axis', 'eyelines', ...(v2 ? [] : ['activity', 'foreground']), ...(!scoped ? ['summary'] : [])], b)
      if (v2) for (const key of ['air', 'activity', 'foreground', 'ambience', 'positions', 'axis', 'eyelines']) validateIndependentText(r[key], `${b}.${key}`, issues, ['positions', 'axis', 'eyelines'].includes(key))
      references(r, b)
    }, !scoped) // Existing saved runs can still finish using their original unit contexts.
    if (scoped) {
      rows(p.shotBriefs, 'payload.shotBriefs', (r, b) => {
        requiredText(r, ['contextId', 'summary'], b)
        if (v2) for (const key of ['summary', 'positions', 'axis', 'eyelines']) validateIndependentText(r[key], `${b}.${key}`, issues, key !== 'summary')
        for (const key of ['positions', 'axis', 'eyelines']) if (r[key] !== undefined && !text(r[key])) fail(`${b}.${key}`, '状态覆盖须为具体非空正文')
        if (r.references !== undefined) references(r, b)
        if (!Array.isArray(p.contexts) || !p.contexts.some(c => record(c) && c.id === r.contextId)) fail(`${b}.contextId`, '须引用已提交的导演场景语境')
      })
      const ids = Array.isArray(p.shotBriefs) ? p.shotBriefs.map(r => record(r) ? r.id : undefined) : []
      if (JSON.stringify(ids) !== JSON.stringify(p.parentShotIds)) fail('payload.shotBriefs', '分镜依据须按 parentShotIds 顺序覆盖全部导演镜头一次，先交齐再派摄影')
    }
  }
  if (value.role === 'acting') rows(p.events, 'payload.events', (r, b) => {
    requiredText(r, ['parentShotId', 'text'], b)
    if (v2 && typeof r.text === 'string') validateIndependentText(withoutQuotedText(r.text), `${b}.text`, issues)
    if (r.continuityGroup !== undefined && !text(r.continuityGroup)) fail(`${b}.continuityGroup`, '不可中断表演组须为非空标识')
  })
  if (value.role === 'cinematography') {
    if (!Number.isSafeInteger(p.actingRevision) || Number(p.actingRevision) < 1) fail('payload.actingRevision', '须引用表演正式修订号')
    const world = chained && Array.isArray(p.shots) ? resolveWorldContinuity(p.shots) : undefined
    if (world) issues.push(...world.issues)
    rows(p.shots, 'payload.shots', (r, b) => {
      requiredText(r, ['parentShotId', 'lens', 'framing', 'foreground', 'midground', 'background', 'movement', 'endFraming', 'sound', 'lighting', 'lightingChange'], b)
      if (v2) {
        requiredText(r, ['title', 'focus', 'cameraPosition', 'summary', ...(chained ? [] : ['opening'])], b)
        for (const key of ['title', 'focus', 'cameraPosition', 'opening', 'summary', 'lens', 'framing', 'foreground', 'midground', 'background', 'movement', 'endFraming', 'sound', 'lighting', 'lightingChange']) {
          validateIndependentText(r[key], `${b}.${key}`, issues, key === 'opening')
        }
      }
      if (!chained && r.worldContinuity !== undefined) fail(b + '.worldContinuity', '历史制作保持原协议，不能混入新轮次的现场状态')
      const explicitTimeline = p.coverageVersion === 1 || (Array.isArray(p.groups) && p.groups.some(group => record(group) && Array.isArray(group.shotIds) && group.shotIds.includes(r.id) && group.performanceTimeline !== undefined))
      strings(r.eventIds, `${b}.eventIds`, explicitTimeline)
      if (r.environmentOnly !== undefined && typeof r.environmentOnly !== 'boolean') fail(`${b}.environmentOnly`, '纯环境或物件空镜须明确 environmentOnly: true，不能用字符串代替')
      if (!v2 && r.spatialContinuity !== undefined) fail(`${b}.spatialContinuity`, '空间对照仅用于 templateVersion: 2，历史无版本正文保持原格式')
      if (r.spatialContinuity !== undefined) issues.push(...validateSpatialContinuity(r.spatialContinuity, `${b}.spatialContinuity`))
      if (!Number.isSafeInteger(r.duration) || Number(r.duration) < 1) fail(`${b}.duration`, '镜头时长须为正整数秒')
      if (world && typeof r.id === 'string') issues.push(...checkShotRhythm(r, world.byShot.get(r.id), b))
    })
    if (shotsOnly) return issues
    rows(p.groups, 'payload.groups', (r, b) => {
      strings(r.shotIds, `${b}.shotIds`)
      if (r.performanceTimeline !== undefined) {
        if (!v2) fail(`${b}.performanceTimeline`, '显式表演时间线仅用于 templateVersion: 2，历史无版本正文保持原格式')
        issues.push(...validatePerformanceTimeline(r.performanceTimeline, `${b}.performanceTimeline`))
      }
      if (chained && r.initialState !== undefined) fail(b + '.initialState', '分组首态由该组首镜接续得到，请移除独立的 initialState')
      if (r.initialState !== undefined) {
        requiredText(r, ['initialState'], b)
        if (v2) validateIndependentText(r.initialState, `${b}.initialState`, issues, true)
      }
      if (r.splitReason !== undefined && !text(r.splitReason)) fail(`${b}.splitReason`, '拆分原因须为具体非空正文')
    })
  }
  const artNames = new Set<string>()
  if (value.role === 'art') rows(p.assets, 'payload.assets', (r, b) => {
    requiredText(r, ['name', 'view', 'prompt'], b)
    if (r.promptEn !== undefined && !text(r.promptEn)) fail(`${b}.promptEn`, '英文提示词须为非空正文；中文与英文放在同一资产条目')
    if (v2) { requiredText(r, ['description'], b); validateIndependentText(r.description, `${b}.description`, issues) }
    if (v2 && text(r.name)) {
      if (!referenceName(r.name)) fail(`${b}.name`, '资产名称须与导演的完整名称一致，不含@、换行或冒号，不带首尾空白')
      if (artNames.has(nameKey(r.name))) fail(`${b}.name`, '资产名称重复，自动连线无法唯一识别；请与导演确定不同对象或变体的名称')
      artNames.add(nameKey(r.name))
    }
    if (typeof r.variant !== 'string') fail(`${b}.variant`, 'variant 须为字符串，无变体使用空字符串')
    if (!categories.includes(String(r.category))) fail(`${b}.category`, '须为 scene / character / prop')
  })
  return issues
}

export const CREW_DELIVERY_HELP = `岗位成果提交后先保存，再自动拼装及建立草稿节点；不调用生成模型。新制作使用 oxlyc_crew_work，程序绑定项目、场次、轮次、岗位、模板版本及递增修订；按固定 workRef 协作，不自行猜测技术编号。底层兼容接口的 projectId、sceneId、runId 必须一致，revision 为本岗位递增修订号，相同版本相同内容可安全重试。
新制作绑定 templateVersion:2、coverageVersion:1、continuityVersion:1。摄影每镜提交 worldContinuity.end，仅全场第一镜及明确 timeJump/sceneChange 转场才填 worldContinuity.initial；各镜和各组开头由程序沿整场顺序继承，省略独立 opening 与 groups[].initialState。完整人物、道具、固定地标、相对位置、表演进度与现场字段以当前轮 oxlyc_crew_work(action=read) 返回的本岗指南为准。旧轮次未绑定 continuityVersion 时沿用原 opening 与 groups[].initialState。历史无版本提交保持原格式。新模板全局声音规则由程序固定写入：不使用背景音乐或连续配乐，保留对白、环境声、动作拟音及按需短暂的非旋律性紧张铺陈与戏剧重音；score 仅兼容历史输入，不要求、不输出其配乐选择，activity/foreground不再必填；摄影 shots 另需 title、focus、cameraPosition、worldContinuity、summary，summary只含本镜事实，切点以完整的 worldContinuity.end 交接，lens只写广角或长焦，不写毫米数或光圈参数，层次虚实写入focus；美术 assets 另需独立可见造型 description，不从prompt自动改写。无和保持是有效作者表达，状态字段不能用裸保持引用前镜；每组自足且不引用上一镜/下一镜/上一组。准确台词只在表演text，sound 写拟音、声画关系及按需情绪音效的具体触发与收束，不能复述台词、写连续配乐或把非场内重音当作人物听到的声音。第一镜提交完整 initial，后续镜头沿已有现场状态起拍，真实first_frame素材最多一个且只用于本组首镜；没有真实素材不填虚假首帧占位。程序只校验明确引用及字段缺项，不另设创作审核。
导演新交接可同次提交 payload.handoff={synopsis:简短背景梗概,notes:完整导演阐述与分镜意图,source:{path:本项目本场原文相对路径,startLine?:起始行,endLine?:结束行}}。程序保留原文和固定版本交接引用 handoffId；不重新誊写整部剧本，摄影默认只读完整岗位成果，不附原文；修改涉及原文或发现缺失、矛盾时，使用同一 handoffId 的 view=source 按需查读，可指定本场 startLine/endLine。使用 oxlyc_crew_status(view=handoff,forRole,handoffId) 读取完整成果，分页读至 complete=true。
payload 按 role：
director: {templateVersion:2,planVersion,parentShotIds:[导演镜头id],contexts:[{id,title,air,activity?,ambience,positions,axis,eyelines,references:[{name,assetRequired?,assetId?,category:scene|character|prop,description,mode?:reference|first_frame|last_frame}]}],shotBriefs:[{id:导演镜头id,contextId,summary,positions?,axis?,eyelines?,references?}]}。新 work 的 templateVersion 和 planVersion 由程序绑定。最初交齐公共语境和逐镜事实，shotBriefs 与 parentShotIds 顺序一致；summary 只写该镜事实，不写整场结局。positions 是完整导演调度依据，保留在交接资料；当前格式各节点开场取首镜在切点的完整现场，含接戏所需画外人物，摄影按导演与正式表演更新状态，不自行改调度。axis/eyelines 写稳定关系或明确适用镜号范围，不能将父镜初始动态状态套到后半组。状态或所需素材变化时在该镜覆盖，同语境后续镜头继承最新依据，恢复时显式覆盖；references 写稳定设定，覆盖时提供完整场景及所需人物道具列表。剧情或空间变化按本轮 workRef 修订，由程序推进版本。无需等待最终分组编号或摄影后返回补写 units；无版本历史已保存内容继续读取，不强制改稿。
acting: {templateVersion:2,planVersion,events:[{id,parentShotId,text,estSeconds?,timingBasis?,reactionSuggestion?,visualSuggestion?,continuityGroup?}]}。新创作主动给内部整数估时estSeconds和简短timingBasis：普通状态展示无台词及需要展开的动作、情绪或信息消化时默认3秒；其余根据台词实际发音音节、所选语速、必要停顿与动作时间线估计，重叠只计一次，总计后一次取整。无必要停顿记0，超过3秒说明具体依据，无试读标文本估算；这些附加字段供摄影读取，不进入text或生成正文，历史成果仍兼容。${crewShotRhythmGuide('acting', true)}每段表演还主动检查本人局部与环境动态镜头，有成立候选就在visualSuggestion交给摄影：写观看对象、具体动态、心境联系、可插入阶段及持续声音关系，不限于台词超过5秒。表演建议只写必须可读的变化、不指定景别，环境客观镜头不要求人物注视；物件与运动符合场景和时代，新增光源、建筑或剧情物件按原职责协调。摄影自主取舍，未采纳不进入必拍事件或增加时长；采纳后按正式表演和已有环境事实落实到镜头字段，必要时局部细分事件，不伪造动作、不重演、不把象征解释写进正文。细分完整表演事件，text 含准确台词与说法，每个事件只归属一次，允许跨镜呈现。须跨视觉镜头但不能跨生成单元截断的连续台词或动作，共用 continuityGroup；真正能独立交接的阶段分别标识。摄影需要在说话过程中切到听者反应时，表演指导配合提供或局部细分既定剧情支持的对应反应事件，写清原说话者、触发字句或语气及同时发生的关系；完整台词只提交一次，不为每句话机械补反应，也不新增剧情事实。
cinematography: {templateVersion:2,planVersion,actingRevision,shots:[{id,parentShotId,eventIds:[表演事件id],duration:正整数秒,title,summary,worldContinuity,lens,focus,cameraPosition,framing,foreground,midground,background,movement,endFraming,sound,lighting,lightingChange,spatialContinuity?,environmentOnly?,continuousTake?}],groups:[{id,shotIds:[镜头id],performanceTimeline,modelKey?,splitReason?}]}。新 work 的模板、导演计划和表演修订由程序绑定。summary 仅写本镜范围内的事实，title 为本镜标题，均不复制准确台词；开场按导演及正式表演落实人物与物件的位置及初态；cameraPosition 写实际机位，framing 与各空间层只补有用的取景和遮挡。镜内变化写 movement，结束取景写 endFraming，切出的动作、视线、接触与道具去向按 worldContinuity.end 交接。不把首镜机位或初始姿态锁为全段约束。各岗共用导演空间依据，随正式动作更新，再由机位推导可见面、画面左右与遮挡；轴线与视线明确生效范围，不能以全局旧状态覆盖当前状态。lens 只写广角或长焦，不写毫米数或光圈参数，focus 写层次虚实与焦点调度，cameraPosition 写机位与角度。摄影为最后创作岗位，本轮完成细拆和最终分组。${crewShotRhythmGuide('cinematography', true)}表演的reactionSuggestion仅供选择，可采纳、调整或忽略，具体景别与拍法只按当前摄影技能选择；采纳后先确保对应表演已纳入正式事件再引用，未采用的建议不需要镜头覆盖，也不计入时长。同样读取visualSuggestion中的本人局部变化和环境动态候选，以具体动态呼应人物心境，是否采用由摄影判断；环境客观镜头可承接人物表演的画外持续阶段，既有声音与动作连续，不能遮掉必须看清的关键变化，不因切换重演或加时。反应镜引用对应表演事件，sound 写清原说话者画外连续、触发时机和听者是否开口，仅描述拟音及声画关系，不引用任何台词、不让听者对原说话者口型。事件不足时先与表演指导对齐受影响部分，不重复引用同一事件来增加镜头。每条生成单元最多30秒，多个镜头按连续剧情尽量合并，通看剩余内容避免短尾巴；不能加速、删减或凑时长。每组只引用同一个导演 contextId，每个镜头和表演事件按顺序覆盖一次。相邻同语境组能合并到30秒内却分开时，在后组写 splitReason 说明台词、动作或场次边界。超过30秒的单镜须由摄影在本轮设计安全交接，程序保留成果并指出需修正的摄影字段，不截断正文。程序按父镜头读取导演语境直接组装，无需导演回填。
art: {templateVersion:2,assets:[{id,name,variant:无变体用空字符串,view,category:scene|character|prop,description,prompt,promptEn,modelKey?}]}。description 为独立可见造型正文，prompt 为中文图片生成提示词，promptEn 为同一设计的完整英文版，均由美术创作。一个资产只交一条，程序将两版分别落画布，标题为原名称及原名称（英文版）；英文版只独立展示，不绑定资产引用、不自动连线或替代中文版，是否使用由用户决定，不自动生成图片。历史单语成果兼容读取。导演确定references.name，美术assets.name逐字沿用，view记录三视图等制作说明，不给资产名称加语言或制作后缀。需要美术的条目标assetRequired:true；不出资产时不等美术、不猜assetId。新稿素材行由程序组装为“@名称：描述”，description 直接写可见事实，匹配的固定造型在素材卡展示一次。稳定资产id不随名称变化；提交整份本轮资产清单。
新建制作由程序绑定 coverageVersion:1，旧 work 与历史交付不自动升级。摄影每组另交 performanceTimeline:[{eventId,start,end,segmentText?,shotSegments?:string[],performer?:string,trigger?:{eventId,at,cue},timingBasis?}]，按本生成段整数秒覆盖本组所有正式事件各一次，0<=start<end<=本组时长。对白、动作和反应可并行，事件时长不累加为成片时长。当前接戏格式按实际覆盖的镜头依序提交自然分开的 shotSegments，每格连续原文，拼合须逐字等于本行 segmentText 或原事件 text，含标点。单人事件的短片段省略说话人或动作主体时，本行可填 performer（正式角色名或旁白）；多人或物件节拍各自写明主体。无法自然拆开时省略 shotSegments，完整表演在其总时段出现一次，切点以 worldContinuity.end 交接。可接续事件跨节点时使用同一 eventId，各行 segmentText 顺序还原完整原文；明确不可拆的 continuityGroup 保持在同组。听者反应可在切入前开始，拥有事件的镜头与该事件时段须有交集。选用的反应使用trigger注明同组源事件、信息或动作到达的时刻at、源正文中的准确片段cue；反应不能早于触发，cue只用于核对不复述进生成正文，声明秒点不是实测发音对齐。比表演estSeconds更短时在timingBasis写清调整依据，不静默加速。没有新增动作的继续镜可以eventIds:[]，但须由本组正式时间线完整覆盖；不能靠重复引用事件或新增无意义动作凑镜头。
每镜另交 spatialContinuity:{axisId,axisEnds:[端点一,端点二],sideAnchors:{A:场景锚点侧,B:另一锚点侧},allowedSides:[A|B|onAxis],cameraSides:[起幅到落幅及必要中间阶段所在侧],eyelines:[{character,target,screenDirection?:left|right|front|back|notVisible}],changeFromPrevious?:{kind:axisChange|cameraCrossing|blockingChange|newContext,basis,eventIds?}}。同语境同轴复用端点与两侧锚点；相邻换轴/换侧及镜内跨侧写具体过渡依据，正式动作引用不能来自无关或尚未发生的事件。eyelines记录起幅，动作变化仍由正式表演承担。程序核对明确结构矛盾，不从文字猜几何、不保证物理取景或成片正确；岗位仍按现有空间规则自查。不增加固定剪辑时长、反应数量、审批岗位或模型调用。
纯环境或物件画面明确shots[].environmentOnly:true时可省略人物关系轴；没有新增人物事件时可用eventIds:[]，不为凑字段伪造动作。画外对白和动作仍可在正式时间线上发生，不因环境画面而删去声音。有正式事件的组须完整安排时间；确无正式事件的纯环境组显式填写performanceTimeline:[]。环境插镜不重置前后人物镜的空间关系。
使用 oxlyc_crew_status 读取已提交数据、资产目录、组装正文与具体等待原因；交付失败使用 oxlyc_retry_crew_delivery 重试，无需重新创作。`

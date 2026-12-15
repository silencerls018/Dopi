import type { CrewRole } from './crewDeliveryContract'
import { crewShotRhythmGuide } from './crewShotRhythm'
import { CREW_EDITABLE_SOUND_POLICY, CREW_SOUND_POLICY } from '../shared/crewSoundPolicy'

const shared = `新版正文先写基础设定与本段起始状态，逐镜按起幅画面、动作与表演、运镜与焦点、落幅画面、声音细节、灯光设计排列。栏目排列不表示过程先后，动作与运镜、焦点同步时用同一具体触发或时段关联。每条视频生成组独立提供场景、人物可见设定、具体道具、空间关系及本组起始状态；视频模型不读取其他生成组。组内每镜也直接写明人物姓名、道具完整可辨认名称、起始状态与实际呈现，不用“同上一镜”“上一镜”“下一镜”“上一组”等跨镜或跨组指代。叙述不以他/她/它或模糊物名代替具体对象；原文台词中的代词原样保留。每栏由负责人作出具体选择，允许无或保持，并明确没有何种效果、保持何种具体状态；不为填满栏目添加运动、移焦、前景或灯光变化。准确台词只在表演事件 text 中出现一次；概述、声音及摄影字段不引用台词原文，声音触发使用具体人物、动作或时间。程序处理编号、版本、时间累计、引用绑定、机械校验与有界重试，不增加审核回合。`

const fields: Record<CrewRole, string> = {
  director: '提交 handoff、contexts、shotBriefs。contexts 每项填写 title、air、ambience、positions、axis、eyelines、references；activity 为有需要的环境活动，foreground 不再是全局必填。references.name 写实际场景名、人物名或道具名；格式为@名称 名称：描述，两个名称完全一致，不加类别或文字设定标签。仅用户需要美术交付的条目标assetRequired:true；不出资产时省略assetId及assetRequired，不等待美术。references.description 写适用的稳定场景/造型/道具事实；变化状态在对应 shotBriefs 明确提供，不能将后段状态提前铺到全组。shotBriefs.summary 写该叙事节拍事实，不抄台词。导演分析继续提供原文依据、解释与表达意图，可交代声音应强调的戏剧转折；ambience 只写实际环境声，score 为历史兼容字段，新制作不填，程序不输出旧配乐选择。',
  acting: '提交 events；每项 text 写清具体人物的动作、可见反应、准确台词、语气、停顿及开口触发。对白正文仅在所属事件出现一次；反应事件独立写清反应者、说话者与同时发生的动作，不依赖前一个事件或镜头。连续对白/不可截断动作按需要使用 continuityGroup。起止状态与动作仍由本岗创作；摄影依据正式事件落实逐镜起始和结束状态，不要求本岗按最终镜数重写表演。',
  cinematography: '提交 shots、groups。每镜填写 title（主体与景别速览）、summary（本镜实际覆盖的已有叙事事实，不抄台词）、lens（只写广角或长焦，不写毫米数或光圈参数）、focus（层次虚实与焦点调度）、cameraPosition（机位位置/高度/角度）、opening（本镜切入瞬间已经成立的人物道具状态与动作阶段，不重抄机位构图）、framing、foreground、midground、background、movement、endFraming、sound（拟音、声画关系及按需使用的短暂紧张铺陈／戏剧重音，写明触发、收束和强弱，不引用台词原文；情绪音效不是场内声源，不为它增添角色反应）、lighting、lightingChange、duration、eventIds。起幅画面按cameraPosition、framing、foreground/midground/background、opening组成，先说明相机在哪里；空间层次显示为前景/中间层/背景，midground不改名，也不改变景别政策。framing和三层交代起幅，镜内变化由movement承载，endFraming写结束构图与正式表演造成的状态。每组填写initialState，第一部分原样选取本组首镜时刻的完整适用状态，含接戏需要的画外人物与尚未入场者；历史缺项才回退首镜opening。不把局部取景当作全场，也不把整块起幅或首镜机位设为全段约束；共用导演空间依据，随正式动作更新，再根据机位推导脸向、画面左右与层次。轴线与视线写明生效范围，后续状态须有正式动作依据。每组最多30秒，各镜均有自己的文字起幅，只有每组首镜可使用一个真实硬首帧输入。切镜保持动作结果和空间连续，不强制与另一个镜头构图相同。最终镜号和累计秒数交程序生成。',
  art: '提交 assets；每项 name 必须与导演 references.name 逐字一致，不追加三视图、人物图或英文版等后缀；制作说明写view。不同对象和独立变体先与导演统一唯一名称，description 为独立的可见设计描述，prompt 为完整中文生图正文，promptEn 为同一设计的完整英文版，均由美术创作。每个资产只交一个条目，程序将两版分别落画布为原名称、原名称（英文版），英文版仅作为独立提示词节点，不绑定资产引用、不自动连线或替代中文版，落画布即完成，是否使用由用户决定；不自动生成图片。category、view、variant 按资产实际填写。先读ksrmj，在保留明确类别、人物身份、必需元素与接戏事实的前提下自主设计未锁定的造型和视觉风格，不机械复刻导演可选方案，也不能删掉指定元素。稳定造型与阶段状态分清，不从生成提示词由程序猜出可见描述；普通陈设无需逐件制作独立资产，反复出现或发生交互且需一致的物件按需要建立资产。',
}

const spatialCoverage = `除明确纯环境空镜外，每镜必填spatialContinuity:{axisId,axisEnds:[端点一,端点二],sideAnchors:{A:轴一侧空间锚点,B:轴另一侧空间锚点},allowedSides:['A'|'B'|'onAxis'],cameraSides:['A'|'B'|'onAxis'],eyelines:[{character,target,screenDirection?:'left'|'right'|'front'|'back'|'notVisible'}],changeFromPrevious?:{kind:'axisChange'|'cameraCrossing'|'blockingChange'|'newContext',basis,eventIds?:[]}}。axisId与axisEnds标识当前关系轴，axisEnds填写人物或路线端点，不把轴的端点当作两侧；sideAnchors用明确现场方位固定A/B含义，同一轴不交换标签。allowedSides只列当前设计允许的侧别，cameraSides按起幅、中间阶段、落幅依次记录机位所在侧（固定时只填一个），不能漏掉运动中途跨侧。eyelines逐项写具体人物看向谁或何处及当前画面方向。与相邻镜存在关系轴、机位侧别、调度或场景变化时填写changeFromPrevious，basis说明可见过渡或导演/正式表演依据，eventIds只引用真实相关事件。空间表与cameraPosition、起幅状态、构图、运动和视线正文须一致；该表只提供明示结构对照，程序通过不代表几何可见性或实际镜头不越轴已获验证。

纯环境或物件空镜明确environmentOnly:true时可eventIds:[]并省略人物空间表，不为满足字段虚构演员动作；已有画外声音可以继续。有正式事件的组仍须完整安排，纯环境组完全没有正式events时performanceTimeline:[]合法。非环境的空eventIds镜头仍须由已有时间线完整覆盖。空镜不重置人物轴，回到人物时仍与前一有效人物机位对照，不能用environmentOnly代替人物反应。`

const coverageShared = '本轮使用独立的表演时间线与逐镜空间对照。所有正式事件保留，准确台词不复制、不删减，重叠时长只计一次。契约版本由程序绑定。'
const coverageFields: Partial<Record<CrewRole, string>> = {
  director: '导演确定当前场景、关系轴与调度变化的依据，摄影负责据此填写逐镜空间对照和组内表演时间线。三人及多人场景须明确当前观看关系，轴线的两个端点与轴线两侧的空间锚点分开描述；改变关系轴、机位跨侧或人物调度时给出实际可见的过渡依据，不凭一句“不越轴”代替空间说明。',
  acting: '每个正式事件只写一次完整表演；同一段连续台词不必为了切听者而拆成不完整句子。被摄影采纳的听者反应须纳入正式事件，写明触发信息、原说话者和同时发生的关系；纯候选reactionSuggestion仍不进入正式时间线。提供estSeconds与timingBasis供摄影排入同一组内时间线，不能因并行观看把原表演改成串行或重复表演。',
  cinematography: `每组必填performanceTimeline:[{eventId,start,end,trigger?:{eventId,at,cue},timingBasis?:string}]。start/end使用从本组0秒开始的整数秒，0<=start<end<=本组总时长；正式事件全组只安排一次，完整覆盖本组表演，同一事件可跨多个视觉镜头但不可跨生成组。并行事件可重叠，时长按时间线计算，不把重叠事件相加。反应的trigger.eventId指向本组提供触发信息的正式事件，at为该信息发生的组内整数秒，cue原样摘取触发事件正文中的短片段供内部核对，反应start不得早于trigger.at；cue不作为新增台词或重复正文输出。event的end-start短于表演estSeconds时必须用timingBasis给出可核实的重新估时依据，不能以卡时长或加速为由压缩。shots.eventIds仍只将每个事件归属一次，后续继续观看已开始表演的镜头可为[]，仅当该镜整个时段已有performanceTimeline覆盖；镜头的画外声与当前可见表演仍写清。

${spatialCoverage}`,
}

const continuityRule = '接戏优先。镜头和节点沿用上一切点的实际位置、姿态、持物、动作和对白进度，包括画外。可换机位、景别和焦点。每个节点独立使用：开场接戏写切入状态，素材与声音规则放固定造型与声音约束，逐镜拍摄按表演、画面、声光各给一处，收尾接戏只列相对本节点开场的实际变化。素材卡与人物造型完全一致时，快照 appearance 逐字复用同名卡的造型短句，程序只展示一次；无卡、换装或局部变化时填写真实造型。每个表演拍尽量一句，每镜画面、声光也各用一句短句；动作衔接和逐字原台词需要多少就写多少。'

const cameraDraftGuide = `摄影先通盘安排事件、声画切点和分组。超过4镜直接分批调用 oxlyc_crew_work，不写整场长文件或合并脚本。
1. action=stage，part 从1递增，payload={shots:[本批2～4镜]}。批次只用于保存，不决定切点和生成分组。只在全场首镜或剧情转场写 initial，跨批从上次落幅接戏。staged 表示暂存成功，继续下一批。read 的 staged 可核对进度。中断换轮后先 read，明确属于本任务的候选可用 read 加 resumeDraft 续写。出错只用同一 part 修订该批，工具输出截断时缩小本批。
2. 全部暂存后 action=submit，payload={shotParts:已存批数,groups:[...]}，shotIndexes 按全场从1起算，时间按各组从0起算。分组或时间线需改时只交这两项。短稿直接 submit 完整 shots、groups。
3. 只写实际变化。worldContinuity.endDelta 代替 end，如 {"characters":[{"name":"甲","gazeTarget":"门口"}],"dialoguePhase":"甲仍在说话"}。人物和道具按姓名或物名更新，新增对象填全，真实移动仍写 movements。省略字段逐字继承，完全无变化可填 {}。固定地标沿用起幅。不要省掉动作进度、表情、接触和声音变化。
4. 关系轴不变时可写 spatialContinuity={sameAxis:true,cameraSides:["A"],directions:{"甲":"right","乙":"notVisible"}}。换侧仍填 changeFromPrevious。directions 代替 eyelines，目标取起幅视线，方向按当前机位写。首镜、换轴、换语境或转场后首个人物镜交完整轴依据。单一事件所属父镜可推定时省略 parentShotId。`

const continuityFields: Record<CrewRole, string> = {
  director: '提交 handoff、contexts、shotBriefs。contexts 写 title、air、ambience、positions、axis、eyelines、references，按需给 activity。素材 name 写准确名称，description 一句写稳定特征，只有需美术的条目标 assetRequired:true。用现场锚点确定人物与物的位置、朝向、视线、接触及画外去向。只在调度发生的节拍写变化及触发。shotBriefs.summary 短句写既有叙事事实，与站位、姿态一致。handoff.analysis 保留原文依据、解释和意图；跳时、换场须有剧本依据。',
  art: fields.art + ' 素材 description 用一句可辨认的稳定设计，名称与引用标记由程序添加。详细生图指令保留在 prompt、promptEn。',
  acting: '提交完整 events。每项 text 写“姓名＋本拍可见动作或反应”，有台词则逐字接上说法和必要停顿。位置或接触有变时写清动作落到哪里；长台词照录。画外说话与听者反应按实际时序并行，跨镜及跨节点从同一姿态、动作阶段和语句进度续演。估时写 estSeconds、timingBasis，真正不可拆的段落才设 continuityGroup。',
  cinematography: `提交 shots、groups。每镜交 title、summary、duration、eventIds、lens、focus、cameraPosition、framing、foreground、midground、background、movement、endFraming、sound、lighting、lightingChange 及 worldContinuity。title 短语点主体，summary 一句写事实，均符合实际位置与姿态。摄影字段用能拍出的最短短语，连读可成一句：cameraPosition 给具体机位，framing 给景别与主体，三层各填独有的遮挡或空间线索，无独有内容写“无”；lens 填广角或长焦。movement 写固定或实际运动，focus 写清晰对象，endFraming 写落幅。sound 写本镜新声源、触发及必要的画外关系；lighting 写本镜可见受光，lightingChange 写实际变化，无新增效果短记“稳定”。按实际拍摄侧核对取景和焦点：光源相对机位及主体的位置、照片朝镜头的正背面、可看见的动作阶段都须成立。背影可收同期对白，口型仅在嘴部入画时描述。各字段只写自己的事实。groups 用 shotIds 或从1起的 shotIndexes，填 performanceTimeline；同语境且每组最多30秒，有合并空间而拆分时注明 splitReason。本轮已指定目标模型且可查提示词长度或时长档位时，提前据此分组，超长先删重复描述，保全原台词与接戏；上限未知时按戏安排。

shots[].worldContinuity={initial?:WorldState,endDelta?:本镜变化,end?:完整WorldState,transition?:{kind:'timeJump'|'sceneChange',basis:string},movements?:[{kind:'character'|'prop',name,basis}]}。第一镜提交 shots[].worldContinuity.initial，每镜在 endDelta 和 end 中选一项。连续切镜及换生成节点时，程序取上一镜 end 作为下一镜的起点；摄影可以换机位、景别与焦点。只有剧本明确跳时或换场，才交 transition（timeJump 或 sceneChange、具体原文依据 basis）和新的完整 initial。每份快照含场景与时间 scene、固定场景锚点 anchors（至少一项 name、location）、所有接戏人物 characters（name、anchor、appearance、position、posture、bodyFacing、faceFacing、gazeTarget、expression、actionPhase、contact）、道具 props（name、anchor、position、state）、实际光照 lighting、环境活动 environment、现场声 sound 和对白进度 dialoguePhase。anchor 引用固定场景锚点；position 写实际相对方位、距离、前后层次或高度。新出现或 anchor／position 改变的人物、道具，在 worldContinuity.movements 填 {kind:character 或 prop,name,basis}，写明从何处到何处及何种行动造成变化。反打只改变画面左右。画外人物与物件沿用名称，交代所处位置及动作；真正无人或无道具时相应数组为空。对白进度标明谁在说、听到哪一拍及是否停顿，台词留在表演正文。未移动的项原样承接。表演恰在镜尾结束且末句已写明同一人物的动作阶段或接触时，end 中复用末句的对应字词；切点仍成立的声音、光照也可逐字复用本镜描述。台词原样保留，画外变化照实填写。spatialContinuity 仅供内部校验。起幅在 cameraPosition 和 framing 交代实际机位及被摄主体；跨轴运动只在 movement 写明从哪里、经过什么参照、到哪里继续看谁。人物看向的目标由 gazeTarget 记录，改变目光的行动与触发由正式表演承载。逐镜 spatialContinuity.eyelines.target 与切入时刻该人物 gazeTarget 使用相同名称，视线在画面的方向由本镜机位推导。此版省略旧 shots[].opening 与 groups[].initialState。

performanceTimeline:[{eventId,start,end,segmentText?,shotSegments?:string[],performer?:string,trigger?:{eventId,at,cue},timingBasis?}]。时段为本组整数秒，0<=start<end<=组时长。并行反应可以重叠，反应不得早于本组触发片段到达的时刻。完整表演的合计安排时长短于 estSeconds 时给出重新估时依据。每个事件按原顺序只挂一次 eventIds，归属镜须与事件时段相交。声音可在归属镜前进入、切出后延续。无新事件的镜头填 []，人物镜的整个时窗须被时间线覆盖。sound 写清具名声源、画内外和口型，反应 trigger 给出实收刺激与时刻。同一行横跨多镜且有自然分开的表演拍时，填写 shotSegments（string[]）。按本行实际覆盖的镜头顺序，每镜一格，每格逐字取该镜执行的连续原文；所有格直接拼接必须等于本行 segmentText，未填 segmentText 时等于该事件 text，含标点。按语意、动作阶段和切点分配。单人事件的短片段省略说话人或动作主体时，本行可填 performer（正式角色名或旁白）；多人或物件节拍各自写明主体。一句话或持续动作没有自然分界时省略 shotSegments，完整表演仅在开始处标总时段一次。各镜切点的姿态、动作进度、接触、视线或道具状况由 worldContinuity.end 如实记录；summary 只写本镜实际可见、可闻的事实。保留原台词及先后顺序，不按字数硬切。可接续的同一事件跨相邻生成节点时，摄影在各组 performanceTimeline 引用同一个 eventId，segmentText 逐字取自 events.text，按顺序拼接还原全文（含标点），每个片段只演、只说一次。首组在 shots[].eventIds 归属该事件，续组只排时间线；前段一直到节点结束，后段从下一节点 0 秒继续。反应的 cue 取自本组实际呈现的片段。明确标为不可分的 continuityGroup 和剧情跳时、换场都不能切入同一事件。

${spatialCoverage}`,
}

export function crewTemplateGuide(role: CrewRole, coverageVersion?: 1, continuityVersion?: 1): string {
  if (continuityVersion === 1) {
    return [continuityRule, crewShotRhythmGuide(role, true), role === 'cinematography' ? cameraDraftGuide : '',
      `固定声音规则由程序写入：${CREW_EDITABLE_SOUND_POLICY}`, continuityFields[role]].filter(Boolean).join('\n\n')
  }
  const coverage = coverageVersion === 1 && coverageFields[role] ? `\n\n${coverageShared}${crewShotRhythmGuide(role, false)}\n\n${coverageFields[role]}` : ''
  return `${shared}\n\n固定声音规则由程序写入，各岗不得改为配乐方案：${CREW_SOUND_POLICY}\n\n${fields[role]}${coverage}`
}

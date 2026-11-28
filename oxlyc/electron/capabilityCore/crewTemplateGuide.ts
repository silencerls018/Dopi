import type { CrewRole } from './crewDeliveryContract'
import { CREW_SOUND_POLICY } from '../shared/crewSoundPolicy'

const shared = `新版正文先写基础设定与本段起始状态，逐镜按起幅画面、动作与表演、运镜与焦点、落幅画面、声音细节、灯光设计排列。栏目排列不表示过程先后，动作与运镜、焦点同步时用同一具体触发或时段关联。每条视频生成组独立提供场景、人物可见设定、具体道具、空间关系及本组起始状态；视频模型不读取其他生成组。组内每镜也直接写明人物姓名、道具完整可辨认名称、起始状态与实际呈现，不用“同上一镜”“上一镜”“下一镜”“上一组”等跨镜或跨组指代。叙述不以他/她/它或模糊物名代替具体对象；原文台词中的代词原样保留。每栏由负责人作出具体选择，允许无或保持，并明确没有何种效果、保持何种具体状态；不为填满栏目添加运动、移焦、前景或灯光变化。准确台词只在表演事件 text 中出现一次；概述、声音及摄影字段不引用台词原文，声音触发使用具体人物、动作或时间。程序处理编号、版本、时间累计、引用绑定、机械校验与有界重试，不增加审核回合。`

const fields: Record<CrewRole, string> = {
  director: '提交 handoff、contexts、shotBriefs。contexts 每项填写 title、air、ambience、positions、axis、eyelines、references；activity 为有需要的环境活动，foreground 不再是全局必填。references.name 写实际场景名、人物名或道具名；格式为@名称 名称：描述，两个名称完全一致，不加类别或文字设定标签。仅用户需要美术交付的条目标assetRequired:true；不出资产时省略assetId及assetRequired，不等待美术。references.description 写适用的稳定场景/造型/道具事实；变化状态在对应 shotBriefs 明确提供，不能将后段状态提前铺到全组。shotBriefs.summary 写该叙事节拍事实，不抄台词。导演分析继续提供原文依据、解释与表达意图，可交代声音应强调的戏剧转折；ambience 只写实际环境声，score 为历史兼容字段，新制作不填，程序不输出旧配乐选择。',
  acting: '提交 events；每项 text 写清具体人物的动作、可见反应、准确台词、语气、停顿及开口触发。对白正文仅在所属事件出现一次；反应事件独立写清反应者、说话者与同时发生的动作，不依赖前一个事件或镜头。连续对白/不可截断动作按需要使用 continuityGroup。起止状态与动作仍由本岗创作；摄影依据正式事件落实逐镜起始和结束状态，不要求本岗按最终镜数重写表演。',
  cinematography: '提交 shots、groups。每镜填写 title（主体与景别速览）、summary（本镜实际覆盖的已有叙事事实，不抄台词）、lens（只写广角或长焦，不写毫米数或光圈参数）、focus（层次虚实与焦点调度）、cameraPosition（机位位置/高度/角度）、opening（本镜切入瞬间已经成立的人物道具状态与动作阶段，不重抄机位构图）、framing、foreground、midground、background、movement、endFraming、sound（拟音、声画关系及按需使用的短暂紧张铺陈／戏剧重音，写明触发、收束和强弱，不引用台词原文；情绪音效不是场内声源，不为它增添角色反应）、lighting、lightingChange、duration、eventIds。起幅画面按cameraPosition、framing、foreground/midground/background、opening组成，先说明相机在哪里；空间层次显示为前景/中间层/背景，midground不改名，也不改变景别政策。framing和三层交代起幅，镜内变化由movement承载，endFraming写结束构图与正式表演造成的状态。每组填写initialState，第一部分原样选取本组首镜时刻的完整适用状态，含接戏需要的画外人物与尚未入场者；历史缺项才回退首镜opening。不把局部取景当作全场，也不把整块起幅或首镜机位设为全段约束；共用导演空间依据，随正式动作更新，再根据机位推导脸向、画面左右与层次。轴线与视线写明生效范围，后续状态须有正式动作依据。每组最多30秒，各镜均有自己的文字起幅，只有每组首镜可使用一个真实硬首帧输入。切镜保持动作结果和空间连续，不强制与另一个镜头构图相同。最终镜号和累计秒数交程序生成。',
  art: '提交 assets；每项 name 必须与导演 references.name 逐字一致，不追加三视图、人物图或英文版等后缀；制作说明写view。不同对象和独立变体先与导演统一唯一名称，description 为独立的可见设计描述，prompt 为完整中文生图正文，promptEn 为同一设计的完整英文版，均由美术创作。每个资产只交一个条目，程序将两版分别落画布为原名称、原名称（英文版），英文版仅作为独立提示词节点，不绑定资产引用、不自动连线或替代中文版，落画布即完成，是否使用由用户决定；不自动生成图片。category、view、variant 按资产实际填写。先读ksrmj，在保留明确类别、人物身份、必需元素与接戏事实的前提下自主设计未锁定的造型和视觉风格，不机械复刻导演可选方案，也不能删掉指定元素。稳定造型与阶段状态分清，不从生成提示词由程序猜出可见描述；普通陈设无需逐件制作独立资产，反复出现或发生交互且需一致的物件按需要建立资产。',
}

const coverageShared = '本轮使用独立的表演时间线与逐镜空间对照。连续对白可以跨视觉镜头，画面切到合理听者时原说话者的声音继续，听者不开口就不对口型；并行反应不额外累加到场景时长。按信息、情绪和必须看清的变化选择切点，不以20秒或30秒为强制切镜门槛，不按人数轮流分配镜头；持续观看更有表现力时可以保留单镜。所有正式事件仍完整保留，准确台词不复制、不删减、不靠加速适配。契约版本由程序绑定，无需作者填写。'
const coverageFields: Partial<Record<CrewRole, string>> = {
  director: '导演确定当前场景、关系轴与调度变化的依据，摄影负责据此填写逐镜空间对照和组内表演时间线。三人及多人场景须明确当前观看关系，轴线的两个端点与轴线两侧的空间锚点分开描述；改变关系轴、机位跨侧或人物调度时给出实际可见的过渡依据，不凭一句“不越轴”代替空间说明。',
  acting: '每个正式事件只写一次完整表演；同一段连续台词不必为了切听者而拆成不完整句子。被摄影采纳的听者反应须纳入正式事件，写明触发信息、原说话者和同时发生的关系；纯候选reactionSuggestion仍不进入正式时间线。提供estSeconds与timingBasis供摄影排入同一组内时间线，不能因并行观看把原表演改成串行或重复表演。',
  cinematography: `每组必填performanceTimeline:[{eventId,start,end,trigger?:{eventId,at,cue},timingBasis?:string}]。start/end使用从本组0秒开始的整数秒，0<=start<end<=本组总时长；正式事件全组只安排一次，完整覆盖本组表演，同一事件可跨多个视觉镜头但不可跨生成组。并行事件可重叠，时长按时间线计算，不把重叠事件相加。反应的trigger.eventId指向本组提供触发信息的正式事件，at为该信息发生的组内整数秒，cue原样摘取触发事件正文中的短片段供内部核对，反应start不得早于trigger.at；cue不作为新增台词或重复正文输出。event的end-start短于表演estSeconds时必须用timingBasis给出可核实的重新估时依据，不能以卡时长或加速为由压缩。shots.eventIds仍只将每个事件归属一次，后续继续观看已开始表演的镜头可为[]，仅当该镜整个时段已有performanceTimeline覆盖；镜头的画外声与当前可见表演仍写清。

除明确纯环境空镜外，每镜必填spatialContinuity:{axisId,axisEnds:[端点一,端点二],sideAnchors:{A:轴一侧空间锚点,B:轴另一侧空间锚点},allowedSides:['A'|'B'|'onAxis'],cameraSides:['A'|'B'|'onAxis'],eyelines:[{character,target,screenDirection?:'left'|'right'|'front'|'back'|'notVisible'}],changeFromPrevious?:{kind:'axisChange'|'cameraCrossing'|'blockingChange'|'newContext',basis,eventIds?:[]}}。axisId与axisEnds标识当前关系轴，axisEnds填写人物或路线端点，不把轴的端点当作两侧；sideAnchors用明确现场方位固定A/B含义，同一轴不交换标签。allowedSides只列当前设计允许的侧别，cameraSides按起幅、中间阶段、落幅依次记录机位所在侧（固定时只填一个），不能漏掉运动中途跨侧。eyelines逐项写具体人物看向谁或何处及当前画面方向。与相邻镜存在关系轴、机位侧别、调度或场景变化时填写changeFromPrevious，basis说明可见过渡或导演/正式表演依据，eventIds只引用真实相关事件。空间表与cameraPosition、opening、构图、运动和视线正文须一致；该表只提供明示结构对照，程序通过不代表几何可见性或实际镜头不越轴已获验证。

纯环境或物件空镜明确environmentOnly:true时可eventIds:[]并省略人物空间表，不为满足字段虚构演员动作；已有画外声音可以继续。有正式事件的组仍须完整安排，纯环境组完全没有正式events时performanceTimeline:[]合法。非环境的空eventIds镜头仍须由已有时间线完整覆盖。空镜不重置人物轴，回到人物时仍与前一有效人物机位对照，不能用environmentOnly代替人物反应。`,
}

export function crewTemplateGuide(role: CrewRole, coverageVersion?: 1): string {
  const coverage = coverageVersion === 1 && coverageFields[role] ? `\n\n${coverageShared}\n\n${coverageFields[role]}` : ''
  return `${shared}\n\n固定声音规则由程序写入，各岗不得改为配乐方案：${CREW_SOUND_POLICY}\n\n${fields[role]}${coverage}`
}

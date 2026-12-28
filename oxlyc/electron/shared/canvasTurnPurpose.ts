/**
 * Classify only high-confidence boundaries. Unknown requests stay on the
 * ordinary assistant path. Context, delivery and media authorization are
 * separate decisions. A quoted example does not describe an operation.
 */
const negative = /^(?:(?:请|你|我|先|暂时|暂|现在|这次|千万|也|就|绝对|再)\s*)*(?:别|不(?:要|用|许|准|需|必|能|想|会|再|做|动|改|写|画|生|出|删|创建|保存|操作)|禁止|无需|不是让|没让|不要再|do not\b|don't\b|never\b)/iu
const project = /节点|选中|所选|选区|画布|资产(?:库|卡)|全剧资产|连线|这(?:个|张|些|段)(?:图|视频|镜头|素材)|(?:引用|连接|连着|所指)的?(?:图|对象|原词)|原节点|写回|入库|(?:第?\d+-\d+|第.{1,6}场).{0,6}(?:场|镜|剧本|提示词)|\b(?:nodes?|canvas|selected|asset library)\b/iu
const consultation = /^(?:(?:请问|请|教我|帮我|给我|你|我想|想|能否|先|只|麻烦|简单|详细|一下|能不能|可以|告诉我|了解一下|讲讲|介绍一下)\s*)*(?:怎么|如何|为什么|怎样|哪个|什么是|解释|说明一下|讲解|了解|举例|演示一下如何|(?:用.{1,8})?翻译|what\b|how\b|why\b|explain\b|translate\b)|(?:怎么|怎样|如何)(?:才能|可以|能|才|在.{0,8})?(?:按场|修改|更改|写回|保存|删除|整理|生成|操作|建|创建|移动|调|换|连线|连|写|导入|使用|调用|清空|编辑)|(?:教程|使用说明|操作方法|是什么意思|有何区别|的区别|操作步骤|模拟一下|如何(?:修改|操作|删除|生成|使用))|(?:是否|能不能|可以|会不会).{0,10}(?:收费|扣费|消耗|花钱)/iu
const prose = /(?:写|作|编|来|讲|创作|生成|续写|作一|润色|分析|翻译|欣赏|比较|改写|给我|喜欢|谈谈).{0,48}(?:诗(?:歌|句|词)?|绝句|律诗|古诗|小令|笑话|故事|散文|文案|广告语|分镜脚本|文章|邮件|小说|歌词|祝福语|对联|段子|童话|作文|短文|教程|台词)|(?:这首|那首|这段|一首|这篇).{0,12}(?:诗|文章|歌词|散文)|(?:总结|概括|分析|梳理|提炼|归纳).{0,24}(?:剧本|剧情|角色关系|故事|人物关系|文档|原文|资料|内容)|(?:剧本|剧情|角色关系).{0,12}(?:梗概|总结|摘要|分析)|(?:今天|明天|现在)(?:星期几|几点|几月|几号|天气)|你是(?:谁|什么)|讲个笑话|^(?:你好|嗨|在吗|早上好|晚上好)[？?。!！\s]*$|\b(?:poem|poetry|haiku|limerick|joke|essay|summarize|translate)\b/iu
const newPrompt = /(?:写|起草|构思|给我|来|生成|设计|编|创作)(?:个|一[个段条份版组]|几[条种个]|.{0,28}的)?(?:生图|绘画|绘图|图片|图像|视频|电影|分镜|英文|中文|通用|AI|MJ|的)*提示词|\b(?:write|draft|compose|give me|create)\b.{0,36}\bprompts?\b/iu
const projectChange = /(?:建|添加|加[入进到]|收[入进]|归入|录入|复制|移[动到]|放[进入到在]|写[回入进到]|填[入进到]|存[到入进]|保存|改名|重命名|删[除掉]?|清空|整理|排版|连接|连起|定位|切换|打开|应用到|导入|更新|修改|改成|替换).{0,18}(?:画布|节点|资产(?:库|卡)|选中|分组)|(?:画布|节点|资产(?:库|卡)).{0,20}(?:保存|写回|新建|创建|移[动到]|改名|删除|改成|改为|替换|分组)|入库|拆资产|拆解.{0,8}资产|按场(?:建|写|做|放)|拆分镜|分场交付|写回|设为定稿|\b(?:add|create|move|edit|update|delete)\b.{0,20}\b(?:node|canvas|assets?)\b/iu
const chatDelivery = /(?:只|仅)(?:要|在|给我|用|发|需|输出|回复|提供)(?:在)?(?:聊天|对话|文字(?!节点)|文本(?!节点)|文案)|贴给我|(?:先|只)(?:给我看|看看|看稿)|(?:别|不要|不必|不用|暂不|先不)(?:实际|直接|再)?(?:写回|保存)|\b(?:chat only|text only|read.only|do not save)\b/iu
const draftOnly = /(?:只|仅)(?:要|在|给我|用|发|需|输出|回复|提供)(?:在)?草稿/u
const preserveNodes = /(?:别|不(?:要|许|准|必|用|能)?|禁止|无需)(?:再|直接|实际|去|自动|随意|擅自)*(?:操作|改动|修改|动|碰|更改|更新|编辑)(?:已有|现有|原有|原来)的?节点/gu
const promptDestination = /在(?:当前|对应|这张|每场的?)?画布(?:上|里|内|中)?(?:写|编写|填写|放置).{0,12}提示词|(?:写入|放[进到入])(?:各自|对应|每个|每一?)的?场次/u
const canvasDelivery = /(?:建|添加|写入|放[进到入]).{0,12}(?:画布|节点)/u
const afterWork = /^(?:然后|做完后?|完成后|建好后?|结束后|之后|再|顺便|同时|接着)(?:再|请|给我|帮我)?(?:告诉我|教我|说明|解释|讲讲|说说|介绍)/u
const media = /(?:出图|生图|重画|重绘|再画|画一[张幅]|生成(?:一[张个幅段条版])?(?:新图|图片?|视频|成片|音频|媒体)|(?:generate|render)\s+(?:an? |the )?(?:image|picture|video))(?!(?:用的?|的)?提示词)/iu
const cancel = /^(?:我|请|先|这次|现在|暂时|就|那|都|还是|算了[,，]?)*(?:不(?:画|改|做|要|用了?|出图|生成|保存|写回)了|算了|取消(?:上[个次一轮条]任务|任务|生成|操作)?|停下|停止(?:生成|任务)?|换个话题|不继续了|cancel|stop)[吧啊啦呀了\s]*$/iu
const forbiddenMedia = /(?:别|不(?:要|准|许|需要|必|用|再|想)?|禁止|无需|没让|不得)(?:你|再|现在|实际|真的|直接|去|给我|帮我|提交|任何|继续|自动|重新|进行|开始|立刻|马上|调用|花钱|\s){0,8}(?:生成(?!提示词)|生图|出图|画了|绘制|渲染|重画|重绘|付费|消耗|扣费)|(?:do not|don't|never)\s+(?:actually\s+)?(?:generate|render|spend|draw)/iu
const forbiddenProject = /(?:不要|不许|无需|不用|禁止|别|不必|先不|暂不|不准|不要再|不)(?:你|再|实际|直接|去|给我|帮我|继续|自动|做|对|在|任何|这里的|\s){0,6}(?:执行|操作|改动|修改|动|碰|更改|更新|写入|编辑)(?:我的|任何|这张|当前|这个|已有的?)?(?:画布|项目|节点|资产库|资产卡)|(?:don't|do not|never)\s+(?:change|modify|edit|touch)\b/iu

export const referencesProject = (command: string) => project.test(command)
export const stripNodePreservation = (text: string) => text.replace(preserveNodes, '')

// Only self-contained conversation. A greeting followed by an action must still be routed by that action.
const smallTalk = /^(?:(?:你们好|您好|你好|嗨|哈[啰喽罗]|在吗|晚上好|早上好|早安|晚安|谢了|谢谢你?|多谢|你叫什么名字|你叫什么|你是谁|我叫什么|介绍一下你自己|hello|hi|hey|thanks|who are you)(?:呀|啊|呢|啦|吗|哦|～|~)*|(?:我叫|叫我|以后叫我|记住我的名字是|我给你起个名字叫|我刚才给你起的名字是|我叫什么|你还记得我叫)[^，。！？\n]{1,30}|[\d\s.+\-*/÷×()=^]+(?:等于几|等于多少|是多少|怎么算|=))$/iu

const personal = /^(?:请|你|帮我|要|以后|一直|务必|记得|记住|一下|我想让你)*(?:我(?:的名字|的昵称)?叫.{1,30}|我的(?:名字|昵称|代号|暗号|偏好)是.{1,50}|(?:你还|你)?记(?:得|不记得|住)我(?:的名字|的昵称|叫什么|是谁|的暗号).{0,20}|我是[谁哪]|我(?:的名字|的代号|的暗号)(?:是|叫)?什么|(?:my name is|call me|what is my name|do you remember my name)\b.{0,40})$/iu

// Terse adjustments inherit the writing task even when a background node is selected.
// Explicit actions and source references are checked separately before taking this path.
export const writingAdjustment = /^(?:请|帮我|能不能|可以|那|就|再|写得|稍微|更)*(?:(?:太|更)?(?:短|长|简洁|精简|简短|详细|具体|自然|口语化?|通俗|生动|正式|温柔|含蓄|押韵|幽默|直白|有趣|清楚|清晰|文艺|丰富|紧凑)(?:一点|一些|点|些|了|点儿)?|(?:换|改)(?:一?个|种|下)(?:风格|语气|说法|版本|结尾|开头)|(?:缩短|精简|扩写|简写|展开|续写|润色|重写|翻译|改写|再写|再来)(?:一下|成.{1,12}|到.{1,10}|一版|一个)?|(?:控制在|不超过|只要|只留|压缩到).{1,8}(?:字|句|行|段)|为什么|然后呢|还有呢|那后来呢|什么意思|(?:make (?:it|that) |a little )?(?:shorter|longer|more formal|simpler)|continue|go on|try again|another version|rewrite it)(?:吧|点|呢|好吗|吗|啊|呀|啦|[!！?？。.])*$/iu

// Describing a camera move in a draft does not by itself reference a video
// node. The caller must still check for project targets and generation verbs.
export function adjustsWriting(text: string) {
  const line = text.trim()
  if (writingAdjustment.test(line)) return true
  if (line.length > 300 || /[\r\n]|查看|读取|分析|检查|导出|发布|生成|出图|生图|上传|下载|保存|制作|创建|渲染|剪辑|素材|附件|文件|清空|工具|技能|任务|工作区|模型|进度|\bskill\b/iu.test(line)) return false
  return /(?:镜头|运镜|画面|光线|构图|视角|色调|节奏|动作|台词|结尾|开头|角色名|第[一二三四五六七八九十\d]+[段句行]).{0,18}(?:慢|快|往|推|拉|移|摇|些|一点|更|太|改|换|删掉|去掉|保留|不变|不要|减少|增加|加强)/u.test(line)
}

export function turnPurpose(text: string) {
  // A pasted screenplay, a document body and fenced content are data.
  const head = text.trim().slice(0, 2400).split(/\x60{3}|(?:^|\n)\s*(?:第[零一二三四五六七八九十\d]+[集场话]|(?:场景|场次)?\s*\d{1,4}-\d{1,4}\s+)|\n\s*(?:原文|原词|原稿|原提示词)\s*[:：]/u, 1)[0]
    .replace(/‘[^’\n]*’|“[^”\n]*”|「[^」\n]*」|"[^"\n]*"|\x60[^\x60\n]*\x60/gu, '「素材」')
  const clauses = head.split(/[，,。；;！!？?\n]|但是|而是/gu).map(s => s.trim()).filter(Boolean)
  const active = clauses.filter(s => !negative.test(s) && !cancel.test(s))
  const command = active.join('，')
  const stopped = clauses.some(s => cancel.test(s))
  const asksHow = consultation.test(command) || active.some(part => consultation.test(part))
  // Identify a concrete destination before interpreting a request for a draft.
  // Reading a source on the canvas does not request delivery there.
  const destination = active.findIndex(part => !consultation.test(part) && !/假如|假设|如果|比如|例如|举例/u.test(part) &&
    (canvasDelivery.test(part) || promptDestination.test(part)))
  const creates = projectChange.test(command) || destination >= 0
  const renders = active.some(part => !consultation.test(part) &&
    media.test(part.replace(/(?:生成|生图|出图|视频|图片)(?:用的?|的)?(?:提示词|节点|草稿)/gu, '提示词')))
  const usesProject = referencesProject(command)
  const writing = prose.test(command) || !usesProject && (smallTalk.test(command) || personal.test(command) ||
    /^(?:请|帮我|你|务必)*(?:记住我.{1,72}|(?:我的?)?(?:昵称|代号|暗号|名字)(?:叫|是)什么|我的?.{1,12}叫什么(?:名字)?)$/u.test(command)) ||
    newPrompt.test(command) && !/(?:原|修改|改写|重写|重新写|优化|润色|改一下|调整).{0,16}提示词/u.test(command)
  const questionIndex = active.findIndex(part => consultation.test(part))
  // A second request for instructions after delivery is not a condition on
  // the first. Retain any independent scene exclusions when routing the work.
  const followupCommand = destination >= 0 && questionIndex > destination && afterWork.test(active[questionIndex])
    ? clauses.filter(part => part !== active[questionIndex]).join('，') : undefined
  const explanation = asksHow && !followupCommand && !active.slice(questionIndex < 0 ? 1 : questionIndex + 1)
    .some(part => !consultation.test(part) && (projectChange.test(part) || media.test(part)))
    && !(/翻译|translate/iu.test(command) && !/如何|怎样|怎么|教程|操作方法/u.test(command)
      && /(?:并|然后|再|后)(?:直接)?(?:写回|写入|存到|保存到|应用到)/u.test(command))
  const cancelled = stopped && (!creates && !renders || cancel.test(clauses.at(-1) ?? ''))
  const draft = draftOnly.test(head)
  const chatOnly = chatDelivery.test(head) || draft && destination < 0
  const textTask = explanation || !creates && !renders && (writing || /^(?:请|帮我|给我|麻烦|你|先|只)*(?:读取?|查看|看看|列出|看一下).{0,24}(?:原文|提示词|原词|文字|内容)(?:[，,].{0,12}(?:原文|贴出|给我))?$/u.test(command))
  const remaining = stripNodePreservation(head)
  const noEditExisting = remaining !== head
  const noMedia = textTask || chatOnly || draft || forbiddenMedia.test(head) ||
    !renders && (stopped || noEditExisting || !!followupCommand || promptDestination.test(command))
  const readOnly = cancelled || textTask || chatOnly || forbiddenProject.test(remaining) || noEditExisting && destination < 0
  const noDelete = /(?:别|不(?:要|必|能|用|准|许)?|禁止|无需|没让)(?:你|再|直接|实际|去|自动|帮我|真的|执行|进行){0,8}(?:把.{1,16})?(?:删|清空)|(?:do not|don't|never) (?:delete|remove)/iu.test(head)
  const noCreate = /(?:不(?:要|必|能|用|准|许)?|别|禁止|无需)(?:再|给我|自动|直接|实际){0,4}(?:建|新建|添加|创建).{0,8}(?:节点|画布|子项目)/u.test(head)
  return { command, cancelled, usesProject, creates, renders, explanation, followupCommand, textTask, chatOnly, readOnly, noMedia, noDelete, noCreate, noEditExisting }
}

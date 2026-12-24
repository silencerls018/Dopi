/** The destination is an existing library card. Publishing a breakdown,
 * updating text and laying out asset groups have separate contracts. */
export type CanvasImageRequest = 'candidate' | 'final'

const image = /(?:这|那|上|此|选中|刚才|生成|当前|最新|刚出|刚生成|第[一二三四五六七八九十\d])(?:的|好|一|个|版|张|幅){0,4}(?:图|图片|成图|张|幅|版)|成图|图片|图像|效果图|候选图|配图|定稿图|选中图/u
const library = /(?:加入|加进|加到|放到|放入|放进|存入|保存到|保存至|归入|导入|添加到|录入|收进|写入|放回|存到|放在|入)(?:到|当前|项目|本项目|的|全剧)*(?:资产库|资产卡)|入库|(?:加|设|存|选|作|添)(?:入|为|成|到|作|进)?候选图?/u
const final = /(?:设为|设成|作为|定为|用作|改成|换成|选为|选作|选成|做为|当作|当成|做)(?:新|正式|最终|当前|这张|的)*(?:定稿|最终版|正式版)|(?:用|就要|就选|选|拿)(?:这|那|刚才|当前|上|最后)(?:个|张|版|一|的|图|成|图片|生成){1,7}定稿|^(?:那就|确认|直接|就|请|现在|给我|帮我|这张|这个|这版|就此|可以|好|那|了|吧|[,!。])*定稿(?:了|吧|就行|[!。])*$/u
const nonCommand = /[?？]|怎么|如何|为啥|为什么|什么叫|教程|举例|比如|假如|如果|是不是|是否|能不能|可不可以|能否|有没有|需要我|等我|先等|先看|先问|撤销|取消|失败|问题|检查|查一下|确认一下|看看|已经|上次说|之前说|我说过|没让|并非|不是让|并不|不想|了吗|了没|没有|[吗呢么][。!]*$/u
const denied = /(?:不|别|勿|禁止|无需|未|没|暂缓|稍后|等会|下次|先停|算了|不要了|等下|还没|待会|等一下|稍等|预览|先确认|先问|还是|或者|考虑|只是说|尚待|之后再|想想|原话|告诉我|解释|是否|之前已)/u
const otherTask = /脚本|剧本|清单|分析|拆解|拆资产|分镜表|视频|音频|批量|所有|全部|多张|参考图|提示词|文案|对白|台词|草稿|原词|资料|角色表|分组|布局|连线|新建|删除|移除|重画|重新生成|再生成|重新出图|生成一[个张幅]|先生成|等生成|生成后/u

// Local publication handles one complete decision. A second requested action
// must travel with the full message instead of being discarded after a write.
const anotherAction = /(?:改名|重命名|命名为|更名|移动|对齐|排列|排版|整理|复制|连线|锁定|解锁|导出|翻译|润色|总结|解释|对比|比较|描述|设计|写(?!入)|讲个|来(?:一)?首|创作|作诗|写诗|故事|[诗词]歌|(?:新建|建|删|改|调整).{0,10}节点|(?:保存|下载)到(?:电脑|本地|桌面)|\b(?:rename|write|export|translate|move|change)\b)/iu

export function mixedImagePublication(text: string) {
  if (text.length > 500) return false
  const request = publicationText(text).normalize('NFKC').replace(/[「《][^」》]+[」》]/gu, '素材')
  if (nonCommand.test(request) || /[“”『』]|^关于“/u.test(request) || !anotherAction.test(request) ||
      !image.test(request) && !/图入库|入库|定稿|候选图/u.test(request)) return false
  return request.split(/[,。;!\n]|然后|并且|同时|顺便|以及|而且|再帮我/u).some(part => !denied.test(part) &&
    (library.test(part) || final.test(part)) && !/清单|拆解|拆资产|全剧资产表|候选提示词|提示词.*(?:入库|资产库)/u.test(part))
}

// Separate trailing conversational feedback from a preceding instruction.
// Questions about the action itself and all negative clauses remain intact.
export function publicationText(text: string) {
  return text.trim().replace(/[\s，,。！!]+(?:你|您)(?:到底|怎么|还|就|真的|是)*听不懂(?:人话|我的话|我说的)?(?:吗|么|嘛|啊|是不是)?[？?!！。]*$/u, '')
}

export function imagePublicationQuery(text: string) {
  return /^(?:你|刚才|这张图?|它|那张图?|这个|上面这张图?|现在|已经|到底|是不是|有没有|给我|帮我|看一下|帮我查一下|确认一下|[，, ])*(?:放进资产库|加入(?:全剧资产库)?|入库|存入资产库|设为定稿|定稿|选为定稿|保存)(?:了|没|没有|成功|吗|么|呢|吧|[?？。！! ])+$/u.test(text.trim()) &&
    /[?？]|吗|么|没/u.test(text)
}

export function canvasImageRequest(text: string): CanvasImageRequest | undefined {
  if (!text || text.length > 320 || /[\n\r\0]|^关于“|[“”『』]|(?:说|回复|写|要求|例如)[:：]/u.test(text)) return
  const raw = publicationText(text).normalize('NFKC').replace(/\s+/gu, '')
  if (anotherAction.test(raw.replace(/[「《][^」》]+[」》]/gu, ''))) return
  const s = raw.replace(/[,。](?:先|暂时)?(?:不要|不用|别|不)(?:直接|改|替换|覆盖|设为|修改|动)?(?:原|旧|当前|已有|现有)?定稿(?:图)?[了吧。!]*$/u, '')
  if (nonCommand.test(s) || otherTask.test(s) || denied.test(s)) return
  if (/^(?:这个|这张|这张图|这个图|这版)定稿了?[,。]?(?:直接|请|给我|帮我)*(?:加入|放入|存入|放进)到?定稿的?资产(?:库)?(?:里|中)?[!。]*$/u.test(s)) return 'final'
  const save = library.test(s)
  if (s !== raw) return save && !final.test(s) ? 'candidate' : undefined
  if (final.test(s) || save && /就(?:用|选|要)?这(?:一)?(?:个|张|版)(?:图)?了(?:$|[,!。])/u.test(s)) return 'final'
  if (save && (image.test(s) || /(?:这|那)(?:个|张|版)|刚才|上面|选中|它|原卡|这幅|此图/u.test(s) ||
    /^(?:可以|好|行|啊|吧|了|请|直接|现在|就|帮我|给我|那|[,。!])*(?:加入|加到|放到|放进|放入|存到|存入|保存到|添加到|放回|入)(?:全剧)?(?:资产库|库)(?:里|面|去|吧|好|了|就行|[,。!])*$/u.test(s))) return 'candidate'
}

/** Feedback on a delivered image does not itself grant a second supplier call. */
export function isImageCorrection(text: string) {
  const s = text.trim()
  if (/重绘|生图|图生图|文生图|绘制|渲染|(?:再|继续)(?:画|做|来)|(?:制作|画|做|来|出)(?:一|两|几|\d+)?(?:张|幅|个)/u.test(s)) return false
  return s.length <= 320 && !/[?？]|(?:怎么|为什么|能否|是否|吗$|视频|音频|分镜|写回|提示词|出图|生成|重画|布局|定稿|入库|资产库|删除|分析|剧本|整理|创建|新建|节点|换个话题|不用改|取消|算了)/u.test(s)
    && /颜色|色调|配色|底色|轮廓|外形|形状|构图|比例|光影|光线|背景|文字|字体|排版|英文|中文|明暗|亮度|画面|饱和度|表情|发型|衣服|服装/u.test(s)
    && /不要|别|不对|不变|错了|不能|不应该|变了|都[是要]|保持|只改|应该是|改成|换成|加上|去掉|太[深浅亮暗]|保留|再[亮暗深浅]/u.test(s)
}

export function explicitImageContinuation(text: string) {
  return /^(?:请|再|那|现在|就|直接|马上|继续|给我|帮我|确认|好|按这个|按刚才的|按新要求|按原要求|用豆包|重新|赶紧|开始|[,， ])*(?:生图|生成|出图|重画|重绘)(?:一张|一个|图片|吧|啊|呀|呢|啦|好|就行|了|[！!。. ])*$/u.test(text.trim())
}

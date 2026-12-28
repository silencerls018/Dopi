import type { AnalysisPublicationMode } from '../shared/drama/publicationMode'

export type AssetRefresh = {
  mode: AnalysisPublicationMode
  rescan: boolean
  missing: boolean
}

// Inspect an instruction, never the proposed answer, attachment text or screenplay body.
// The model cannot opt into a wider write mode with a tool parameter.
export function assetRefresh(answer: string): AssetRefresh | undefined {
  if (!answer || answer.length > 500 || /[\r\n]/u.test(answer)) return
  const text = answer.normalize('NFKC').replace(/\s+/gu, '')
    .replace(/《[^》]*》|“[^”]*”|「[^」]*」|"[^"]*"/gu, '')
  if (/[?？]|吗|能否|是否|怎么|如何|为啥|什么|请问|假如|如果|例如|比如|还是|或者|假设|教程|原文:|剧本:|台词|示例|演示|解释|翻译|帮我写|进度|查一下|失败|功能|说过|希望能|支持|打算|可不可以/u.test(text)) return
  if (/暂停|暂缓|取消|撤销|等我|先看|看看|先给|预览|审核|核对|确认后|等确认|再决定|稍后|先别|只列|只拆|仅拆|只分析|仅分析|只读|先分析|先不|先停|先等等|先不要|不用了|算了|演练|模拟/u.test(text)) return
  if (/(?:不|别|勿|禁止|无需|拒绝|未授权|暂时不)(?:要|用|必|能|可以)?(?:再|直接|自动|马上|去|让我|给我|先|做|清空后)*(?:拆|重新|替|取代|更换|更新|动|删|移除|清|覆盖|执行|操作|导入|写|发布|建卡|入库|保存|加入|放入)/u.test(text)) return
  if (!/资产|清单|拆解结果|剧本/u.test(text)) return
  if (/^\S{1,12}:|(?:角色|旁白|对白|电话|画外音|系统|指令|示范|原话|例子):|(?:帮我|请)?(?:改写|润色|复述|建议|讨论|研究|讲解|比较|评估)|(?:刚才|上次|之前|没让你|并未|不是让你).{0,8}(?:说|让你|叫你)|[「“"『‘\x60]/u.test(text)) return
  if (/只在聊天|只在对话|先给我|不落库|不改库|不要发布|不要提交|只要清单|先保留草稿|只要草稿|不要合并|别动原库|只做|仅做|只想看|不要动库|仅预览/u.test(text)) return
  const rescan = /(?:重(?:新|头)|从头|全部重)[^,。!;]{0,28}(?:扫描|扫一遍|识别|提取|分析|拆(?:分|解)?)|重拆|重扫|再扫一遍/u.test(text)
  const missing = /(?:没(?:有)?|缺少?|无|未)(?:添加|生成|上传|选|配|出|了|过|图片的|有)*图|补齐?(?:没有|剩下|缺少|缺失|其余|空白|缺)?的?(?:资产)?图|(?:已|有)图.{0,10}(?:不动|跳过|保留)/u.test(text)
  const keep = missing || /(?:保留|留下|留着|沿用|保住|继承|带上|继续用|保存好).{0,26}(?:图|照片|定稿|候选|上传|添加|已生成)|(?:图片?|定稿|候选|照片|有图的).{0,12}(?:保留|不变|不要动|别动|留下|不动|照旧|留着|不能丢)|保图/u.test(text)
  const replace = /(?:替换(?:掉)?|取代|覆盖|换掉|重建)(?:目前|原有|现有|原来|之前|已有|全部|所有|整个|当前|旧|的|项目|本项目|正式|全局|全剧|整剧)*(?:资产|清单|拆解结果)|(?:现有|旧版?|原有|已有|当前|之前)(?:的|全剧|全局)*(?:资产库?|清单|拆解结果)(?:全部|完全|都|清空后|彻底|一并)*(?:换成|替换|覆盖|清空)|(?:清空|弃用|丢弃|抛弃)(?:此前|之前|原有|原来|现有|所有|全部|已有|旧版?|的)*(?:拆解结果|资产清单|资产库)/u.test(text)
  const scan = rescan || /拆解?|提取|扫描/u.test(text) && /剧本|全剧|整剧|资产/u.test(text) && !/拆解(?:结果|清单|稿)|已经拆|刚拆|刚完成|入库/u.test(text)
  if (!replace && !(scan && missing) && !(rescan && /资产/u.test(text))) return
  if (replace && /(?:资产库?|清单)(?:里|中|内|上|的)*(?:图|照片|定稿|缩略图|封面|视频|音乐|配色|单个|提示词|字段|标签|名称|名字|标题|编号|路径|一项|某|第|一张|一个|角色|人物|场景|道具)/u.test(text)) return
  if (replace && !scan && !/清单|拆解结果|新稿|新版|整剧|全剧|全部|全局|所有|现有资产|原有资产|旧资产/u.test(text)) return
  if (replace && /(?:备份|导出|历史记录|还原|恢复)(?:文件|压缩包|图片|照片|中的|里的|到|成|目录)|从备份|用备份/u.test(text)) return
  if (/(?:别|请勿|不要|不用|禁止|不能|无需|不允许|不可以|请先别)[^,。!;]{0,30}(?:替换|覆盖|清空|取代|重建|弃用|拆|扫描|入库|换掉)/u.test(text)) return
  if (/单独|其中|仅限|部分|指定角色|只改|只换|只替换|只更新|只扫描|只重拆|(?:换掉|替换|覆盖)(?:现有|已有|旧)?资产(?:库)?(?:里|中|内|中的|里的|的)(?:某|一|部分|人物|角色|场景|道具|图|提示词)/u.test(text)) return
  if (replace && /(?:不要|不需|别|不用|不)保留(?:旧|现有|原|之前的)?(?:图|图片|照片|定稿|候选)/u.test(text))
    return missing ? undefined : { mode: 'replace', rescan: scan, missing: false }
  return { mode: replace ? keep ? 'replace-keep-images' : 'replace' : 'append', rescan: scan, missing }
}

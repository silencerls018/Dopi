// A request can specify a count, shot, model or resolution between the verb and “站位图”.
function diagramModifiers(value:string):boolean {
  const text=value.trim()
  if (text.startsWith('的')) return false
  return !text.replace(/一下|[一这那几][张幅个份批组套]|(?:上一?|下一?|这|那|本|每一?|各|当前|第[一二三四五六七八九十\d]+)(?:个)?(?:镜头|镜|场|集|组)|全部|所有|整场|全剧|新的?|[a-z]*\d[a-z\d_:./×-]*|[\s、的]/giu,'')
}

function requestsDiagram(clause:string):boolean {
  const subject=/(?:人物|镜头|逐镜)?站位(?:参考图|图片?|线稿|草稿)|走位图|人物位置图|(?:人物|镜头|逐镜)站位/gu
  for (const match of clause.matchAll(subject)) {
    const before=clause.slice(0,match.index),after=clause.slice(match.index+match[0].length).trim()
    if (/(?:选(?:一下|择|定|用)?|挑选|切换|更换|指定)\s*$/u.test(before) && /^的?模型[吧啊]?$/u.test(after) ||
        /^(?:的?模型(?:想|要)?(?:切换|更换|换|选)|(?:要|先|重新)?(?:选择|选|挑|切换|更换|指定)(?:一下|个)?模型)[吧啊]?$/u.test(after)) return true
    // “把本镜人物站位重做一遍” names the shot first; “按站位图生成视频” uses it as an input.
    if (!/(?:按(?:照)?|用|参考|根据|看)(?:这张|那张|已有的?)?\s*$/u.test(before) &&
        /^(?:请|帮我|给我|也|先|都|全部|重新|再|单独)*(?:重做|重画|重绘|重来|修改|补画|绘制|出图|生成|画|做)(?:好|出来|一下|一遍|一张|完|吧)*$/u.test(after)) return true
    if (match[0].endsWith('站位') || !/^(?:吧|啊|即可|就行|给我看看)?$/u.test(after)) continue
    const action=[...before.matchAll(/生成|重画|重做|重绘|补画|制作|绘制|修改|调整|画|做|想要|我需要|给我|来一张/gu)].at(-1)
    if (action && diagramModifiers(before.slice(action.index+action[0].length))) return true
  }
  return false
}

export function isShotBlockingDraftRequest(text:string):boolean {
  const clauses=text.split(/[，,；;。！？!?\r\n]/u).map(part=>part.trim()).filter(Boolean)
  const excluded=/(?:不用|不要|不需要|不必|无需|先不|暂不|禁止|不想|(?:不|(?<!分)别)(?:再|重新)?(?:画|生成|制作|绘制|做|选)|没(?:有)?(?:叫|让|要求)|不是(?:让你|要)|如何|怎样|怎么|是否|为什么|想知道|什么模型|哪(?:些|个|款|家)模型|已经|刚才|如果|假如|比如|举例|只问)/u
  let requested=false
  for (const [index,clause] of clauses.entries()) {
    if (/^(?:但|不过|本次|这次|我|还是)*(?:(?:只|仅)(?:要|写|需(?:要)?|提供)(?:文字|词|说明|图例|提示词)|(?:不用|不要|无需|不必|暂不|先不|别)(?:真的|实际|再)?(?:出图|生图|画图|画站位图|生成站位图|站位图)(?:了|吧)?$)/u.test(clause)) requested=false
    if (excluded.test(clause)) continue
    if (requestsDiagram(clause)) requested=true
    // Only a diagram image-node request supplies an implicit object to a standalone “用…模型生成”.
    const previous=clauses[index-1]
    if (previous && !excluded.test(previous) && /站位图(?:的)?提示词.{0,16}(?:创建|建成|建为|图片节点).{0,12}(?:图片节点|建立|创建|建出来)/u.test(previous) &&
        /^(?:再|然后|接着)?(?:用|使用).{1,40}模型(?:直接)?(?:生成|出图)(?:吧|一下)?$/u.test(clause)) requested=true
  }
  return requested
}

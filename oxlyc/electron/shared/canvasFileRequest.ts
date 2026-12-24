// Only the user's request can enable exporting. Attachment text and tool results
// are never passed here. Ignore examples, quoted passages and fenced source.
const file = /文件(?!夹|名)|附件|文档|字幕|下载链接|\b(?:srt|vtt|ass|ssa|txt|md|markdown|json|csv|tsv|files?|documents?|subtitles?)\b/iu
const decline = /(?:不要|不需要|不用|别|禁止|无需|不准|没让你)(?!(?:直接)?(?:覆盖|修改|改动|替换|删除|动)原)[^,，。！\n]{0,9}(?:保存|导出|生成|下载|文件|附件|写入)|只(?:要|在|发|贴).{0,8}(?:聊天|正文|文本|对话)|\b(?:do not|don't|never)\s+(?:save|create|export|send|write)\b/iu
const notRequest = /^(?:(?:请问|请教|教我|告诉我|我想知道)?(?:为什么|如何|怎么(?:才能)?)|能否支持|能不能支持|假设|如果|例如|比如|>|["“]|(?:你们?)?(?:不能|能|可以|支持|会).{0,14}(?:文件|字幕|附件|文档)(?:吗|么|嘛)[?？。]*$)|^(?:can you|do you support|how (?:can|do))\s+(?:create|generate|export|write)\s+files?\s*\?/iu
const create = /(?:打包|导出|另存|保存(?:为|成|一份)?|存成|做成|整理成|输出|生成|写成|写一[份个]|交付|转成|转为|发送|提供|制作).{0,26}(?:文件(?!夹|名)|附件|文档|字幕|下载|srt|vtt|ass|ssa|txt|markdown|md\b|json|csv|tsv)/iu
const send = /(?:给我|发我|发给我|发(?:一[份个])?(?=文件(?!夹|名)|附件|字幕)|给一份|出一份|给个|我要|发个|来个)(?!看|读|检查|核对|分析|解释|总结|找|打开|翻译|拆).{0,16}(?:文件(?!夹|名)|附件|文档|字幕|下载|srt|vtt|txt|markdown|md\b|json|csv|tsv)(?:[呗啊呀吧呢了哦嘛就行。！!？?，, ]|$)|(?:文件(?!夹|名)|文档|字幕|附件|srt|vtt|txt|markdown|csv|json).{0,24}(?:给我一份|直接给我|给我(?:[吧呗吗]|$)|发我|发给我|导出|另存|保存(?:为|一份)|供我下载|下载链接)/iu
const english = /\b(?:export|save|write|send|create|generate|download|make|give me)\b.{0,45}\b(?:files?|documents?|subtitles?|srt|vtt|ass|ssa|txt|markdown|md|json|csv|tsv)\b/iu

export function asksForCanvasFile(message: string) {
  const text = message.trim().split(/(?:^|\n)\s*(?:原文|原稿|原词|剧本正文|以下是原文|字幕原文)\s*[:：]/u, 1)[0]
    .replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)/gu, '')
    .replace(/“[^”\n]*”|「[^」\n]*」|‘[^’\n]*’|"[^"\n]*"/gu, '素材').trim()
  const request = text.length > 800 ? text.slice(0, 300) + '\n' + text.slice(-400) : text
  if (decline.test(request)) return false
  return request.split(/[。；！\n]/u).some(line => {
    const part = line.trim()
    return file.test(part) && !notRequest.test(part) && (create.test(part) || send.test(part) || english.test(part))
  })
}

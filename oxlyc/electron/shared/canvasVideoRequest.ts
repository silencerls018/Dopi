import type { CanvasAssistantAttachment } from './canvasAttachments'

export const videoProcessingGuidance = '处理本轮视频附件用 oxlyc_canvas_run 调用 oxlyc_process_video，可一次完成压缩、缩放、截取时段、转 MP4、静音。用清单中的 attachmentId，按用户要求传参数，未指定大小时自动压缩。不要把视频发给生视频模型或当文本文件交付，成功后聊天自动显示新文件。'

export function isCanvasVideoAttachment(file: Pick<CanvasAssistantAttachment, 'kind' | 'contentType' | 'fileName'>) {
  return file.kind === 'file' && (/^video\//iu.test(file.contentType) || /\.(?:mp4|mov|mkv|webm|m4v|avi|ogv)$/iu.test(file.fileName))
}

// The user grants a transformation of an attachment, never arbitrary file or shell access.
// Numerical parameters are supplied by the model, including for relative times and spoken units.
const reduce = /压缩|压(?:到|成|小|一下|一压|至)|缩小|减小|变小|瘦身|小一?点|小一些|小一半|弄小|更小|减一半|降低.{0,6}(?:码率|大小)|(?:控制|调|改|降|限制|做|处理|弄|不超|别超|不大于|小于).{0,8}\d+(?:\.\d+)?\s*(?:[kmg]i?b?|兆)|\b(?:compress|shrink|smaller|downsize|reduce|fit under)\b/iu
const scale = /分辨率|缩放|降采样|尺寸|画幅|改宽|改高|(?:调|改|转|缩|降|输出|导出|压|做).{0,8}\d{2,4}\s*(?:p\b|[x×*]|像素)|\b(?:resize|scale|downscale)\b/iu
const trim = /截取|剪[下取掉切出短裁辑]|裁[剪切短]|切[下出掉]|去[除掉].{0,10}(?:开头|结尾|片头|片尾|秒)|(?:取|截|只留|保留|导出|留下).{0,10}(?:秒|分钟|[:：]\d\d)|\b(?:trim|clip (?:(?:it|this|the)\b|from)|cut|extract a segment)\b/iu
const mute = /静音|消音|去[掉除].{0,5}(?:音[频轨]|声音|原声)|无声版|不要声音|不要音轨|\b(?:mute|no audio|remove (?:the )?audio)\b/iu
const convert = /转码|转封装|(?:转换|转成|改成|转为|改为|另存|导出|输出|转|做).{0,6}(?:mp4|h\.?264)|\b(?:convert|re-?encode|transcode)\b/iu
const declining = /(?:别|不要|不需要|禁止|不许|不用|不必|无需|没让你|不要再)(?:你|帮我|实际|做|执行|再|去|进行)*\s*(?:压(?:缩|小|成|到)|缩小|剪辑|截取|静音|转码|处理|导出|生成文件)|\b(?:do not|don't|never)\s+(?:convert|compress|resize|trim|process|cut|export)\b/iu
const discusses = /怎么|为什么|如何|教我|操作方法|教程|能否支持|有没有.{0,8}功能|可不可以.{0,8}(?:视频|文件)[？?]?$|(?:支持|可以|能|允许).{0,8}(?:视频|压缩|缩放|剪辑|转码)(?:吗|么|嘛)[？?]?$|(?:视频)?压缩(?:包|文件夹)|压缩(?:这段|这个|一下|这份|下)?(?:台词|文章|文字|脚本|剧本|提示词|文案|内容|故事)|\b(?:why|how (?:do|to|can)|tutorial)\b/iu

/** A numeric size in the request is a hard ceiling, even if the tool call omits it. */
function byteCeiling(text: string) {
  const matches = Array.from(text.matchAll(/(\d+(?:\.\d+)?)\s*(kib|kb|k|mib|mb|m|gib|gb|g|兆)(?![a-z])/giu))
  const last = matches.at(-1)
  if (!last || !reduce.test(text)) return
  const units: Record<string, number> = { kib: 1024, kb: 1000, k: 1000, mib: 1048576, mb: 1e6, m: 1e6, 兆: 1e6, gib: 1073741824, gb: 1e9, g: 1e9 }
  return Math.floor(Number(last[1]) * units[last[2].toLowerCase()])
}

export function canvasVideoRequest(message: string) {
  const request = message.normalize('NFKC').trim().split(/\x60{3}|(?:^|\n)\s*(?:原文|原稿|原词|剧本正文|提示词|字幕原文)[:：]/u, 1)[0]
    .replace(/“[^”\n]*”|「[^」\n]*」|‘[^’\n]*’|"[^"\n]*"|\x60[^\x60\n]*\x60/gu, '素材').trim().slice(0, 1600)
  if (!request || declining.test(request) || discusses.test(request)) return
  const compress = reduce.test(request)
  const resize = scale.test(request) && /调|改|压|缩|降|转|变|设|处理|输出|导出|resize|scale/iu.test(request)
  const clip = trim.test(request)
  const silent = mute.test(request) && !/(?:不要|别|不用|无需|不能|请勿).{0,9}(?:静音|去掉|去除|消音)|(?:别|不要|不能|不许).{0,10}(?:删|去|断|丢).{0,6}(?:音频|音轨|声音|原声)|\b(?:do not|don't|never)\s+(?:mute|remove)\b/iu.test(request)
  if (!compress && !resize && !clip && !silent && !convert.test(request)) return
  if (/^(?:分析|总结|查看|检查|说说|查一下|告诉我|解释|对比|描述)|(?:只|仅)(?:看|分析|解释|讨论|需要说明|想知道|读)/u.test(request)) return
  return { compress, resize, clip, silent, ceiling: byteCeiling(request) }
}

export type CanvasVideoRequest = NonNullable<ReturnType<typeof canvasVideoRequest>>

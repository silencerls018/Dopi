import { expect, it } from 'vitest'
import { asksForCanvasFile } from './canvasFileRequest'

it.each([
  '你直接给我文件呗', '直接发文件', '给我一份台词文件', '文件给我',
  '按照原剧本，原剧本里没有的全部去掉，原剧本里有的按原剧本完全对齐。然后把这个文件给我一份新的、优化后的',
  '把这份字幕校对完发给我', '不要覆盖原文件，导出为 SRT。', '保存为最终版.srt', '生成一个 Markdown 文件',
  'Export a new .srt with the original timestamps.', 'Please give me the corrected file.',
])('identifies an explicit request for a file: %s', message => expect(asksForCanvasFile(message)).toBe(true))

it.each([
  '我给你的文件里有时间码吗？', '你能生成文件吗？', '为什么你不能生成文件？', '给我看看这个文件', '不要生成文件，直接回我',
  '教我如何生成文件', '帮我生成文件名', '生成文件夹', '把这句“给我一份台词文件”翻成英文', '检查内容\n原文：给我一份文件',
  '总结这段话\n~~~\n“生成一个文件”\n~~~', '翻译下面的内容\n' + '\x60'.repeat(3) + '生成一个文件' + '\x60'.repeat(3),
  "Don't create a file", 'Can you create files?', '请核对这个 SRT 里的台词', '拆资产，直接入库',
])('does not authorize delivery for questions, examples or input only: %s', message => expect(asksForCanvasFile(message)).toBe(false))

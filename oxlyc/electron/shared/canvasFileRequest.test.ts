import { expect, it } from 'vitest'
import { asksForCanvasFile, explicitlyDeclinesCanvasFile, requestsWorkspaceOutput } from './canvasFileRequest'

const promptRequest = [
  '怎么找到提示词？',
  '整理要求',
  '1. 人物用正脸，不要背影。不要动原稿。',
  '2. 格式要求',
  '(a) 以 MD 文件形式提供。',
  '(b) 每条独立代码块，标题用英文。',
].join('\n')

it.each([
  '拆资产，提取角色和场景，仅以 Markdown 交付', '这些结果用 .md 交付',
  promptRequest, '提示词以 MD 文件形式提供', '用 .md 格式发给我', '请用 Markdown 格式提供',
  '我不是要你给我文件吗？', '请检查原稿后导出新的 MD 文件', '帮我导出所有提示词，命名为 Hunter.md',
  '不要生成节点，直接给我 MD 文件', '不要改动原来的文件，给我新文件',
  '你直接给我文件呗', '直接发文件', '给我一份台词文件', '文件给我',
  '按照原剧本，原剧本里没有的全部去掉，原剧本里有的按原剧本完全对齐。然后把这个文件给我一份新的、优化后的',
  '把这份字幕校对完发给我', '不要覆盖原文件，导出为 SRT。', '保存为最终版.srt', '生成一个 Markdown 文件',
  'Export a new .srt with the original timestamps.', 'Please give me the corrected file.',
  '我不是让你给我MD文件吗？你在搞什么呀？我不用你往那个资产库里写了',
  '我不是让你给我 MD 文件吗？', '我刚才不是说了只要 MD 吗？', '我要的是 MD 文件，不要写入资产库。',
  '不要写入画布，请给我一个 .md 文件', '只要 MD，不用往资产库里写',
  '不要修改原文件，另存成 Hunter.md', '别改原文件，直接发给我 Hunter.md',
  '把 Hunter.md 补发给我', '补发一下 MD 文件', '重新导出为「提示词.md」', '给我一份 CSV',
  '给我一个文本文件', '给我 MD 文件！只在原画布里查看资料。', '把不同人物分别整理成 Markdown 文件',
])('identifies an explicit request for a file: %s', message => {
  expect(asksForCanvasFile(message)).toBe(true)
  expect(requestsWorkspaceOutput(message)).toBe(true)
  expect(explicitlyDeclinesCanvasFile(message)).toBe(false)
})

it.each([
  '我给你的文件里有时间码吗？', '你能生成文件吗？', '为什么你不能生成文件？', '给我看看这个文件', '不要生成文件，直接回我',
  '教我如何生成文件', '帮我生成文件名', '生成文件夹', '把这句“给我一份台词文件”翻成英文', '检查内容\n原文：给我一份文件',
  '总结这段话\n~~~\n“生成一个文件”\n~~~', '翻译下面的内容\n' + '\x60'.repeat(3) + '生成一个文件' + '\x60'.repeat(3),
  "Don't create a file", 'Can you create files?', '请核对这个 SRT 里的台词', '拆资产，直接入库',
  '文件去哪儿了？告诉我位置，我自己去找可以吗？',
  '为什么总是被系统拦截？', '能不能以 MD 文件形式提供？', '能否用 .md 格式发给我？',
  '我说的是生成文件的方法', '帮我检查一下文件生成的时间', '请告诉我 MD 文件保存到了哪里', '给我一份修改建议吧',
  '那我去哪儿找他呀？为什么被拦截？被谁拦截了呀？', 'Hunter.md 在哪？', '你能生成 MD 文件吗？', '可以补发 MD 文件吗？',
  '给我一份建议', '给我一份导出文件的建议', '给我看看 Hunter.md', '我只要看看这个文件', '请看一下这个文件的生成时间',
  '请分析这句话：我不是让你给我MD文件吗？', '为什么不直接给我 MD 文件？',
  '例如，给我 MD 文件。', '总结以下内容：给我一份 MD 文件', '翻译：\n> 补发 Hunter.md', '检查原稿：请导出 Markdown',
  '整理角色关系\n1-1 日 内 书店\n小王：给我一份 MD 文件。', '分析这段对白\n剧本：\n顾客：发我文件。',
  '翻译下面的文字\n~~~md\n写一个文件\n~~~', '总结这段话：\x60给我一个文件\x60', '「给我文件」是什么意思？',
])('does not authorize delivery for questions, examples or input only: %s', message => {
  expect(asksForCanvasFile(message)).toBe(false)
  expect(requestsWorkspaceOutput(message)).toBe(false)
  expect(requestsWorkspaceOutput(message, true)).toBe(false)
})

it.each([
  '只在聊天里回答，不要保存文件。', '帮我做一个 Skill，但不需要交付文件', '我不是让你不要给我MD文件吗？',
  '不要生成文件，别写入画布', '不用发文件给我，贴正文就行', '只读，不要导出', '仅查看', '只要正文',
  '只告诉我位置就行', '给我 MD 文件，先不要导出。', '我没让你给我文件', '不要补发 Hunter.md',
  '我没有让你生成文件', '给我 MD 文件，不要写入资产库也不要导出文件', '只要文字，不允许生成文件',
  '请不要给我文件，也不要改原文件', '我不是让你生成文件，我只是问一下', '给我一份建议',
])('honors explicit refusals and read-only requests even on a revision: %s', message => {
  expect(explicitlyDeclinesCanvasFile(message)).toBe(true)
  expect(asksForCanvasFile(message)).toBe(false)
  expect(requestsWorkspaceOutput(message, true)).toBe(false)
})

it.each([
  '做一个 Skill', '把这套规则做成能导入的 Skill', '帮我把整理好的文件打包', '帮我开发一个小游戏',
  '创建一个网页并打包交付', '制作一份表格', '给我一个交互式图表', 'Build a zip archive.',
])('preserves workspace output for new deliverables: %s', message => {
  expect(requestsWorkspaceOutput(message)).toBe(true)
  expect(explicitlyDeclinesCanvasFile(message)).toBe(false)
})

it.each(['再加一行备注', '把第二行删掉', '精简一点', '标题换成英文', '补充说明'])('revises an imported copy only: %s', message => {
  expect(requestsWorkspaceOutput(message)).toBe(false)
  expect(requestsWorkspaceOutput(message, true)).toBe(true)
  expect(explicitlyDeclinesCanvasFile(message)).toBe(false)
})

it.each(['用附件生成一张图', '参考这个文件做一个网页', '参考文档制作一个小游戏'])('distinguishes input from file delivery: %s', message => {
  expect(asksForCanvasFile(message)).toBe(false)
})

it.each(['', '好的', '谢谢', '不要写入资产库', '不要动原文件', '能不能以 MD 文件形式提供？', '能否用 .md 格式发给我？',
  '你能把文件给我吗？', '可以补发 MD 文件吗？', 'Can you send me the file?'])('distinguishes an ambiguous turn from a refusal: %s', message => {
  expect(asksForCanvasFile(message)).toBe(false)
  expect(requestsWorkspaceOutput(message, true)).toBe(false)
  expect(explicitlyDeclinesCanvasFile(message)).toBe(false)
})

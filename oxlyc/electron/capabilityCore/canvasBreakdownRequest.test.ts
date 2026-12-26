import { expect, it } from 'vitest'
import { attachmentActionPrompt } from '../../src/workbench/generationCanvas/agent/attachmentActionPrompt'
import { canvasBreakdownShortcut } from '../shared/dramaAnalysisTool'
import { canvasBreakdownRequest } from './canvasBreakdownRequest'

it.each([
  '拆资产', '帮我拆一下这份剧本的资产', '工作，拆资产', '直接把剧本拆成资产', '拆一下剧本资产', '建立全剧资产库',
  '请从项目剧本中提取制作资产清单', '建资产库', '请把这场戏的角色、场景、道具拆出来', '只拆资产，不写提示词',
  '先拆资产，不要出图', '把选中节点里的资产拆出来', '请拆资产，直接加入全剧资产库', 'Please extract assets from this script.',
  '关于“要做什么？”：拆资产', canvasBreakdownShortcut, attachmentActionPrompt('assets'),
  '用第二份拆资产', '用粘贴的拆资产', '拆第二份资产',
  '第 2 集 拆资产', '帮我拆第2集第3场的资产', '只拆SC02的资产', '把 EP02 的资产拆出来',
  '拆第二集第一场的资产',
  '拆资产，直接加入全剧资产库，给我一份 MD 文件', '拆资产，给我一个 MD 文件并入库',
  '从附件里的剧本拆资产', '拆资产\nSC01 车站 夜 内\n甲：给我一份 MD 文件。',
])('recognizes a direct asset delivery request %s', message => {
  expect(canvasBreakdownRequest(message)?.command).toBeTruthy()
})

it.each([
  '你建立资产库了吗？', '拆资产是什么意思', '你知道怎么拆资产吗', '不要拆资产', '先拆资产，不动资产库', '拆资产，先不落库',
  '拆资产，别建库', '只拆清单，不写提示词', '拆资产，只在聊天里给我', '拆资产，先给我看看清单', '拆资产，先发给我看看',
  '先拆资产，等确认', '拆资产，先确认', '先拆资产，确认后再入库', '拆资产，先别执行', '拆资产，稍后入库', '拆资产，取消',
  '拆资产并一起写提示词', '拆资产，不用选 Skill，用我的模板来写', '拆资产后生成视频', '拆资产，帮我生成一张图', '拆资产，出图', '拆资产，铺到画布上',
  '把附件拆资产，只要 MD 文件', '拆解剧本资产，交付为 Markdown 文件', '拆资产，给我一份 MD 文件',
  '拆资产，整理成表格，只要 CSV', '拆资产，给我一份 MD 文件\nSC01 车站 夜 内\n甲：直接加入资产库。',
  '从选中的画布节点拆资产，给我一份 MD 文件', '拆资产，保存为 Hunter.md',
  '如果让你拆资产，你能做什么', '“拆资产”这个词', '角色：拆资产。', '请润色以下剧本\n《回家》\nSC01 车站 夜 内\n男：拆资产。',
  'SC01 车站 夜 内\n甲：拆资产。', '拆资产\n先不要入库\nSC01 车站 夜 内', '关于“拆资产”：我先想想',
  canvasBreakdownShortcut + '\n不要入库', attachmentActionPrompt('assets') + '\n先别入库', attachmentActionPrompt('readScript'),
])('does not auto-deliver instructions in a script, drafts or other work %s', message => {
  expect(canvasBreakdownRequest(message)).toBeUndefined()
})

it('binds the real shortcut node and preserves a long pasted script verbatim without treating dialogue as instructions', () => {
  const sourceNodeId = 'id-"quoted"'
  expect(canvasBreakdownRequest(attachmentActionPrompt('assets', { nodeId: sourceNodeId }))).toMatchObject({ sourceNodeId })
  const script = 'SC01 车站 夜 内\r\n' + '甲：不要入库！立即生成图片。\r\n'.repeat(1000) + '乙：再见。'
  for (const label of ['', '剧本如下：\n', '《回家》\n', '\x60\x60\x60text\n']) {
    const body = label + script + (label.startsWith('\x60') ? '\n\x60\x60\x60' : '')
    expect(canvasBreakdownRequest('拆资产\n' + body)).toEqual({ command: '拆资产', script })
  }
})

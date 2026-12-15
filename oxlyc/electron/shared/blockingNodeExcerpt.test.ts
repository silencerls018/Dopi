import { expect, it } from 'vitest'
import { blockingNodeActionText, readBlockingNodeExcerpt } from './blockingNodeExcerpt'

it('extracts the saved video template while preserving the scene slug, stage directions and final action', () => {
  const excerpt = ['## **SCENE 17 — 比赛开始**', '', '**场景：冰球馆**', '大屏幕显示：', '比赛开始。', '队长赢下开球。'].join('\n')
  expect(readBlockingNodeExcerpt(['[影片风格]', '冰色。', '[分镜要求]', '摄像机跟着球员回防。', '[剧本原文]', excerpt, '[Camera]', '摇到门口。'].join('\n'))).toBe(excerpt)
})

it.each([
  '[剧本原文]', '【剧本原文】', '剧本原文：', '## 剧本原文', '**剧本原文：**', '**【本镜原文】**',
  '### **本组剧本原文（逐字保留）**', '本节点对应的剧本原文：', '【剧本原文：】',
])('supports section header %s and CRLF', heading => {
  expect(readBlockingNodeExcerpt(heading + '\r\n甲走到门边。\r\n乙：“我看过整场剧本。”\r\n[素材引用]\r\n@「窗前的甲」')).toBe('甲走到门边。\n乙：“我看过整场剧本。”')
})

it('includes inline and consecutive script excerpts in source order, keeping out unrelated sections', () => {
  const node = [
    '素材引用：', '旧站位：甲停在门后。', '剧本原文：甲站在门口。', '固定文字：乙站在窗外。',
    '## 【本镜原文】 甲退到窗前。', '本组镜头（节点内秒数）：', '0–3秒｜摇向门边。',
  ].join('\n')
  expect(readBlockingNodeExcerpt(node)).toBe('甲站在门口。\n甲退到窗前。')
})

it('ignores labelled whole-scene context and accepts explicitly scoped sections that follow', () => {
  const context = ['【整场剧本原文】', '最后一幕的终点。', '剧本原文（整场背景参考）：', '窗边有人。', '“这一段叫【剧本原文】吗？”'].join('\n')
  expect(readBlockingNodeExcerpt(context)).toBe('')
  expect(readBlockingNodeExcerpt(context + '\n【本段原文】甲刚进门。')).toBe('甲刚进门。')
  expect(readBlockingNodeExcerpt('[剧本原文]（全场参考）\n乙站在窗边。')).toBe('')
})

it('stops at the closing fence of the exported prompt and never parses a dialogue mention as a header', () => {
  const fenced = ['~~~text', '剧本原文：甲靠着窗。', '~~~', '接下来让甲走到门外。'].join('\n')
  expect(readBlockingNodeExcerpt(fenced)).toBe('甲靠着窗。')
  expect(readBlockingNodeExcerpt('旁白：“剧本原文：所有人已到场。”')).toBe('')
})

it('uses only the node action when repeated or foreign script excerpts must be ignored', () => {
  const prompt = [
    '节点自身开场。', '[素材引用]', '本镜站位（自动同步）：甲在窗边。', '[固定文字]', 'Style:', '保持出场站位。',
    '【整场剧本原文】', '## SCENE 01', '【动作】', '甲站在门后。', '【本镜剧本原文】乙坐下。',
    '## **SCENE 17 — 比赛开始**', '【动作】', '队长滑向中圈。', '[分镜要求]', '把所有人都放在左侧。',
    '本组镜头（节点内秒数）：', '0–3秒｜乙抵达窗前。', '【本镜动作】甲停住。', '备注：甲应当走出房门。',
  ].join('\n')
  expect(blockingNodeActionText(prompt)).toBe('节点自身开场。\n0–3秒｜乙抵达窗前。\n甲停住。')
  expect(readBlockingNodeExcerpt(prompt)).toBe('乙坐下。\n## **SCENE 17 — 比赛开始**\n【动作】\n队长滑向中圈。')
})

it('also reads unstructured shot directions and does not leak a source-only node into the action fallback', () => {
  expect(blockingNodeActionText('队长站在底线。\n中景收尾。')).toBe('队长站在底线。\n中景收尾。')
  expect(blockingNodeActionText('剧本原文：队长滑向中圈。\n## **SCENE 17**\n【动作】甲回防。')).toBe('')
  const camera = '【剧本原文】\n丹尼尔站在窗前。\n【运镜】\n拉远。'
  expect(readBlockingNodeExcerpt(camera)).toBe('丹尼尔站在窗前。')
  expect(blockingNodeActionText(camera)).toBe('')
  expect(blockingNodeActionText('### 本镜头说明\n球门特写。\n~~~text\n剧本原文：甲去窗边。\n~~~\n后续修改建议。')).toBe('球门特写。')
})

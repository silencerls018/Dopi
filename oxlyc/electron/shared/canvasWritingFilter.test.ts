import { expect, it } from 'vitest'
import { canvasWritingFilter } from './canvasWritingFilter'

it.each([
  ['把资产库里没生成的场景和道具的提示词都写出来', ['scene', 'prop'], 'image'],
  ['请为没有出图的角色写提示词', ['character'], 'image'],
  ['帮我给未生成图片的道具写词', ['prop'], 'image'],
  ['给资产库没图的卡片补提示词', ['scene', 'prop', 'character'], 'image'],
  ['把还没写提示词的场景和道具补齐', ['scene', 'prop'], 'prompt'],
  ['给没生成提示词的角色写提示词', ['character'], 'prompt'],
  ['补全场景里提示词为空的卡片', ['scene'], 'prompt'],
  ['为全剧资产中缺少提示词的卡写词', ['scene', 'prop', 'character'], 'prompt'],
])('keeps the requested predicate in %s', (text, categories, missing) => {
  expect(canvasWritingFilter(text as string)).toEqual({ categories, missing })
})

it.each([
  '重写全部道具提示词', '给未出图的场景出图', '把这个没图的道具写词',
  '给没有出图的场景和缺少提示词的道具写词', '请拆分镜\n给没图的道具写词',
  '不要给未生成的角色写词', '请给选中的道具节点写提示词', '为什么要给没有图的角色写词？',
])('does not guess a uniform batch criterion for %s', text => {
  expect(canvasWritingFilter(text)).toBeUndefined()
})

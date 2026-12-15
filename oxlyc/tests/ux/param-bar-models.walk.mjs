// R13：验证「主次分层」底栏对其它参数多的模型同样统一生效（seedream 7参数 / wan 含负向提示 / kling）。
// 用法: node tests/ux/param-bar-models.walk.mjs
// 使用内置模型并构造含 3 个参数多模型节点的项目,逐个选中、测量底栏宽度并打开高级设置截图。
import fs from 'node:fs'
import path from 'node:path'
import { repoRoot, withModelWalk, selectModelNode } from './fixtures/openModelWalk.mjs'

const shotsDir = path.join(repoRoot, 'tests/ux/shots/parambar-models')
fs.mkdirSync(shotsDir, { recursive: true })

const mk = (id, kind, x, y, meta) => ({ id, kind, title: id, position: { x, y }, size: { width: 340, height: 270 }, prompt: '镜头', references: [], history: [], status: 'idle', categoryId: 'shots', shotIndex: 1, renderKind: 'shot-frame', meta })
const nodes = [
  mk('n-seedream', 'image', 120, 120, { modelKey: 'doubao-seedream-4.5', modelLabel: 'Seedream 4.5', modelVendor: 'apimart', archetype: { id: 'seedream', modeId: 't2i' } }),
  mk('n-wan', 'video', 520, 120, { modelKey: 'wan2.7', modelLabel: 'Wan 2.7', modelVendor: 'apimart', archetype: { id: 'wan-2.7', modeId: 't2v' } }),
  mk('n-kling', 'video', 920, 120, { modelKey: 'kling-3.0', modelLabel: 'Kling 3.0', modelVendor: 'kie', archetype: { id: 'kling-3.0', modeId: 't2v' } }),
]
let n = 0
const snap = async (win, name) => { n += 1; await win.screenshot({ path: path.join(shotsDir, `${String(n).padStart(2,'0')}-${name}.png`) }); console.log(`  · shot ${name}`) }

await withModelWalk('parambar-models-0001', '多模型参数栏验证', nodes, async win => {
  await snap(win, 'canvas')
  for (const node of nodes) {
    const card = await selectModelNode(win, node.id)
    const measure = await card.evaluate(el => ({
      width: Math.round(el.getBoundingClientRect().width),
      clipped: el.scrollWidth > el.clientWidth + 1,
    }))
    console.log(node.meta.modelLabel, measure)
    await snap(win, `bar-${node.id}`)
    const advanced = win.locator(`[data-node-id="${node.id}"]`).getByRole('button', { name: '高级设置', exact: true })
    if (await advanced.isVisible()) {
      await advanced.click()
      await win.getByRole('dialog', { name: '高级设置', exact: true }).waitFor({ timeout: 5000 })
      await snap(win, `advanced-${node.id}`)
      await win.keyboard.press('Escape')
    }
  }
})

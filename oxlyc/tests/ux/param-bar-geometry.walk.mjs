// R13 几何实测：D2 参数栏在「多供应商 Seedance」下是否截断（供应商下拉 + 多参数 pill 超 880px）。
// 用法: node tests/ux/param-bar-geometry.walk.mjs
// 使用内置模型和合成 Seedance 项目。选中视频节点后量 composer 卡 / 参数栏 / 生成钮的几何，判断是否裁切。
import fs from 'node:fs'
import path from 'node:path'
import { repoRoot, withModelWalk, selectModelNode } from './fixtures/openModelWalk.mjs'

const shotsDir = path.join(repoRoot, 'tests/ux/shots/parambar')
fs.mkdirSync(shotsDir, { recursive: true })

const nodes = [{
  id: 'seedance-video', kind: 'video', title: 'Seedance 测试镜头', status: 'idle',
  position: { x: 420, y: 200 }, size: { width: 340, height: 270 },
  prompt: '镜头', references: [], history: [], categoryId: 'shots', shotIndex: 1,
  renderKind: 'shot-frame', meta: {
    modelKey: 'doubao-seedance-2.0', modelLabel: 'Seedance 2.0', modelVendor: 'apimart',
    archetype: { id: 'seedance-2-apimart', modeId: 'omni' },
  },
}]
let n = 0
const snap = async (win, name) => { n += 1; await win.screenshot({ path: path.join(shotsDir, `${String(n).padStart(2,'0')}-${name}.png`) }); console.log(`  · shot ${name}`) }

await withModelWalk('parambar-walk', '参数栏几何实测', nodes, async win => {
  await snap(win, 'canvas')
  const card = await selectModelNode(win, nodes[0].id)
  const measure = await card.evaluate(el => ({
    width: Math.round(el.getBoundingClientRect().width),
    clipped: el.scrollWidth > el.clientWidth + 1,
  }))
  console.log('Seedance parameter card', measure)
  await snap(win, 'node-selected')
  await win.locator(`[data-node-id="${nodes[0].id}"]`).getByRole('button', { name: '生成参数', exact: true }).click()
  await win.getByRole('dialog', { name: '生成参数面板', exact: true }).waitFor({ timeout: 5000 })
  await snap(win, 'parameter-panel')
})

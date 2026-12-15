// R13：2026-07-29 新接 5 个 apimart 模型的真机走查——每个节点选中后截图，人眼验：
//   模型名/模式段（Vidu 参考生 · HH1.1 三模式 · Wan 角色参考）/变体段（Vidu 标准|Mix）/参数条/参考槽。
// 用法: node tests/ux/new-models-20260729.walk.mjs（先 pnpm build，走 dist 产物）
import fs from 'node:fs'
import path from 'node:path'
import { repoRoot, withModelWalk, selectModelNode } from './fixtures/openModelWalk.mjs'

const shotsDir = path.join(repoRoot, 'tests/ux/shots/new-models-20260729')
fs.mkdirSync(shotsDir, { recursive: true })

const mk = (id, kind, x, y, meta) => ({ id, kind, title: id, position: { x, y }, size: { width: 340, height: 270 }, prompt: '镜头', references: [], history: [], status: 'idle', categoryId: 'shots', shotIndex: 1, renderKind: 'shot-frame', meta })
const nodes = [
  mk('n-vidu', 'video', 120, 120, { modelKey: 'viduq3', modelLabel: 'Vidu Q3', modelVendor: 'apimart', archetype: { id: 'vidu-q3', modeId: 'ref', variantId: 'standard' } }),
  mk('n-klingturbo', 'video', 520, 120, { modelKey: 'kling-3.0-turbo', modelLabel: '可灵 3.0 Turbo', modelVendor: 'apimart', archetype: { id: 'kling-3.0-turbo', modeId: 't2v' } }),
  mk('n-hh11', 'video', 920, 120, { modelKey: 'happyhorse-1.1', modelLabel: 'HappyHorse 1.1', modelVendor: 'apimart', archetype: { id: 'happyhorse-1.1', modeId: 'ref' } }),
  mk('n-s5pro', 'image', 120, 480, { modelKey: 'doubao-seedream-5-0-pro', modelLabel: 'Seedream 5.0 Pro', modelVendor: 'apimart', archetype: { id: 'seedream-5-pro', modeId: 'edit' } }),
  mk('n-wanref', 'video', 520, 480, { modelKey: 'wan2.7', modelLabel: 'Wan 2.7', modelVendor: 'apimart', archetype: { id: 'wan-2.7', modeId: 'ref' } }),
]
let n = 0
const snap = async (win, name) => { n += 1; await win.screenshot({ path: path.join(shotsDir, `${String(n).padStart(2,'0')}-${name}.png`) }); console.log(`  · shot ${name}`) }

await withModelWalk('new-models-0001', '新模型走查', nodes, async win => {
  await snap(win, 'canvas-overview')
  for (const node of nodes) {
    await selectModelNode(win, node.id)
    await snap(win, node.meta.archetype.id)
  }
})

import './inline-node-composer.fixture'
import { useGenerationCanvasStore as canvas } from '../../src/workbench/generationCanvas/store/generationCanvasStore'

// Unique URLs preserve reference identity while reusing two test-only patterns.
const references = Array.from({ length: 8 }, (_, i) => `/tests/ux/fixtures/reference-${i % 2 ? 'b' : 'a'}.png?ref=${i}`)
const store = canvas.getState()
const node = store.nodes[0]
store.updateNode(node.id, {
  position: { x: 130, y: 110 }, size: { width: 600, height: 240 },
  title: '输入框排版 · 可操作试版',
  prompt: '镜头02：白虎的手仍按在玄武右肩上，视线落在伤口处，语气很轻地判断这只是皮外伤。\n玄武随后抬眼，视线越过白虎按肩的手落到帐门方向的地面上。\n平静地指出裂掉的是兵器，右肩伤口不再渗血，错开的甲片保持裂开。\n\n竹影落在帐帘上，夜风拂过，远处传来微弱的脚步声。\n人物停顿片刻，目光转向来人。\n'.repeat(3),
  meta: { modelKey: 'fixture-seedance', modelLabel: 'LibTV · Seedance 2.5', modelVendor: 'fixture', vendor: 'fixture', archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' }, aspect_ratio: '21:9', aspect_ratio_user_set: true, duration: 27, resolution: '480p', referenceImageUrls: references },
})
store.updateNode('node-1', { title: '可添加的参考素材', position: { x: 800, y: 160 }, size: { width: 260, height: 260 }, result: { type: 'image', url: '/tests/ux/fixtures/reference-b.png?ref=extra', createdAt: 1 }, status: 'success' })
store.selectNode(node.id)
document.documentElement.dataset.mantineColorScheme = 'dark'
// This disposable preview has no account bridge; keep generation inert while all editing is live.
document.addEventListener('click', event => {
  if ((event.target as Element).closest('[data-inline-generate]')) { event.preventDefault(); event.stopImmediatePropagation() }
}, true)

import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const styleSource = fs.readFileSync(path.join(__dirname, 'globals.css'), 'utf8')
const canvasStyleSource = fs.readFileSync(
  path.join(__dirname, '../workbench/generationCanvas/styles/generationCanvas.css'),
  'utf8',
)

// 画布"被挤到上半屏、下面露底色"的事故契约：全屏壳的文档层必须锁死滚动。
// clip 比 hidden 更彻底：连滚动容器身份都没有，caret 的 scroll-into-view
// 与任何浮层撑高都不可能把 app 顶出视口。
describe('document scroll lock contract', () => {
  it('keeps html and body non-scrollable', () => {
    const entry = fs.readFileSync(path.join(__dirname, 'index.css'), 'utf8')
    expect(entry).toContain("@import './globals.css'")
    expect(styleSource).toMatch(/body\s*\{[^}]*position:\s*relative/)
    expect(styleSource).toMatch(/html,\s*body\s*\{[^}]*overscroll-behavior:\s*none[^}]*overflow:\s*clip[^}]*\}/)
  })

  // stage 曾是滚动容器（overflow:hidden）：节点文本框 caret 的 scroll-into-view 把它
  // 滚走 ~266px，所有 absolute 子层（星空/遮罩/变换层）整体上移、下面露 stage 底色。
  it('keeps the canvas stage a non-scroll container', () => {
    expect(canvasStyleSource).toMatch(/\.generation-canvas-v2__stage\s*\{[^}]*overflow:\s*clip[^}]*\}/)
  })
})

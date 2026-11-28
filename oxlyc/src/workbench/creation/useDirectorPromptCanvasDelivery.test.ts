// 导演的最终提示词消息只能自动落画布一次。节点是否仍存在不是消费凭据：用户删除节点或
// 新建空白场次后，历史消息绝不能再次把旧视频节点“复活”。本仓没有组件 hook 测试环境，
// 因此直接守住收据和依赖边界这两个导致回归的结构。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const dir = path.dirname(fileURLToPath(import.meta.url))
const source = fs.readFileSync(path.join(dir, 'useDirectorPromptCanvasDelivery.ts'), 'utf8')

describe('导演提示词自动落画布的一次性消费契约', () => {
  it('按项目和活动消息保存持久化消费收据', () => {
    expect(source).toContain('oxlyc.director-prompt-canvas-delivered:${projectId}:${eventId}')
    expect(source).toContain("window.localStorage.setItem(key, '1')")
    expect(source).toContain('if (hasDeliveryReceipt(receipt)) {')
    expect(source).toContain('continue')
    expect(source.indexOf('.archive(archiveEntry)')).toBeLessThan(source.indexOf('if (hasDeliveryReceipt(receipt)) {'))
  })

  it('不再监听画布节点变化触发历史消息重投', () => {
    expect(source).not.toContain('useGenerationCanvasStore')
    expect(source).not.toContain('canvasRevision')
  })

  it('接收程序完成的导演最终卡并沿用同一个画布交付流程', () => {
    expect(source).toContain('isProgramFinalActivity(event)')
    expect(source).toContain('parseAcceptedProgramFinalPayload(event.content)')
    expect(source).toContain('deliverDirectorPromptToCanvas(payload')
  })
})

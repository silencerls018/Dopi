// 项目库场次卡与侧边栏必须共用同一个入口：先关闭项目库覆盖层，再切换画布。
// 否则画布虽已切换，覆盖层仍挡在上面，用户看到的就是“点击没有反应”。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const dir = path.dirname(fileURLToPath(import.meta.url))

describe('项目库场次进入画布', () => {
  it('统一入口先关闭项目库，再调用画布切换', () => {
    const shell = fs.readFileSync(path.join(dir, 'WorkbenchShell.tsx'), 'utf8')
    const handler = shell.slice(shell.indexOf('const handleOpenProjectCanvas'), shell.indexOf('const handleOpenProjectCanvas') + 360)
    const leave = shell.slice(shell.indexOf('const leaveProjectLibrary'), shell.indexOf('const handleOpenProjectCanvas'))
    expect(leave).toContain('setProjectLibraryActive(false)')
    expect(leave).toContain('setBotMode(false)')
    expect(handler).toContain('leaveProjectLibrary()')
    expect(handler.indexOf('leaveProjectLibrary()')).toBeLessThan(handler.indexOf('onOpenProjectCanvas?.'))
    expect(handler).toContain('onOpenProjectCanvas?.(nextProjectId, canvasId)')
    expect(shell).toContain('projectLibrary({ openProjectCanvas: handleOpenProjectCanvas, leaveLibrary: leaveProjectLibrary })')
    expect(shell).toContain('onOpenProjectCanvas={handleOpenProjectCanvas}')
  })
})

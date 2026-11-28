import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const dir = path.dirname(fileURLToPath(import.meta.url))
const read = (file: string): string => fs.readFileSync(path.join(dir, file), 'utf8')

describe('工作台标题栏快捷入口', () => {
  it('主题与任务入口依次位于窗口控制按钮之前', () => {
    const actions = read('WorkbenchTitlebarActions.tsx')
    const shell = read('../../workbench/WorkbenchShell.tsx')

    expect(actions.indexOf('<ThemeToggleButton')).toBeLessThan(actions.indexOf('<TaskCenterButton'))
    expect(shell.indexOf('<WorkbenchTitlebarActions')).toBeLessThan(shell.indexOf('<WindowControls'))
  })

  it('任务状态使用空闲感叹号、运行蓝色和失败红色问号', () => {
    const taskButton = read('../../workbench/taskCenter/TaskCenterButton.tsx')

    expect(taskButton).toContain("tone === 'failed' ? 'task-help' : 'task-alert'")
    expect(taskButton).toContain("tone === 'busy'")
    expect(taskButton).toContain('text-oxlyc-accent')
    expect(taskButton).toContain('text-oxlyc-danger')
  })

  it('通用设置不再重复显示主题切换入口', () => {
    const settings = read('../../workbench/settings/SettingsDialog.tsx')
    expect(settings).not.toContain('<ThemeToggleButton')
  })
})

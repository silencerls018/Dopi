import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const dir = path.dirname(fileURLToPath(import.meta.url))
const read = (file: string): string => fs.readFileSync(path.join(dir, file), 'utf8')

describe('工作台左下角导航契约', () => {
  it('按画布、BOT 模式、创作、设置的顺序纵向常驻', () => {
    const source = read('WorkbenchNavigationRail.tsx')
    const tokens = [
      'workspace.generationTab',
      'botMode.button',
      'workspace.creationTab',
      '<CThinkRailEntry />',
      'settings.title',
    ]
    const positions = tokens.map((token) => source.indexOf(token))
    expect(positions.every((position) => position >= 0)).toBe(true)
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
    expect(source).toContain('mt-auto flex w-full flex-col')
    expect(source).not.toContain('<TaskCenterButton')
  })

  it('logo 下方不再显示项目库、项目名、模式切换和去出片按钮', () => {
    const appBar = read('OxlycAppBar.tsx')
    expect(appBar).not.toContain("t('appBar.projectLibrary')")
    expect(appBar).not.toContain('projectTitle')
    expect(appBar).not.toContain('oxlyc-appbar__breadcrumb-seg--name')
    expect(appBar).not.toContain('<OxlycStepper')
    expect(appBar).not.toContain('appBar.goToProduce')
  })

  it('所有导航入口共用同一套可见文字样式', () => {
    const navigation = read('WorkbenchNavigationRail.tsx')
    const styles = read('navigationRailStyles.ts')

    expect(navigation).toContain('NAVIGATION_RAIL_LABEL_CLASS')
    expect(styles).toContain('font-oxlyc-sans')
    expect(styles).toContain('text-micro')
  })

  it('C-Think 运行时才显示其入口', () => {
    expect(read('CThinkRailEntry.tsx')).toContain('if (!running) return null')
  })
})

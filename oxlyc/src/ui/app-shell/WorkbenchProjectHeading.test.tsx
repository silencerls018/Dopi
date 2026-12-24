import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { WorkbenchProjectHeading } from './WorkbenchProjectHeading'

const canvas = vi.hoisted(() => ({
  projectId: 'project-a',
  activeCanvasId: 'scene-3',
  canvases: [
    { id: 'scene-1', name: '1-1' },
    { id: 'scene-3', name: '1-3', sceneSummary: '小小修理铺' },
  ],
}))
vi.mock('../../workbench/project/projectCanvasStore', () => ({
  useProjectCanvasStore: (select: (state: typeof canvas) => unknown) => select(canvas),
}))
vi.mock('../../workbench/dramaAssets/skillBreakdownTask', () => ({
  getSkillBreakdownTask: (projectId: string) => projectId,
  useSkillBreakdownTask: (projectId: string) => ({ status: projectId === 'project-a' ? 'paused' : 'idle' }),
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const render = (projectId: string, canvasActive = true) => renderToStaticMarkup(
  <WorkbenchProjectHeading projectId={projectId} projectName="少年与机器人" onRenameProject={vi.fn()} canvasActive={canvasActive} />,
)

describe('标题栏当前画布', () => {
  it('保留项目改名入口，显示活动场次和项目的资产库、拆解进度', () => {
    const html = render('project-a')
    expect(html).toContain('aria-label="library.renameProject"')
    expect(html).toContain('title="1-3 · 小小修理铺"')
    expect(html).toContain('class="canvas-scene-switcher__name">1-3</span>')
    expect(html.match(/aria-label="全剧资产库"/g)).toHaveLength(1)
    expect(html).toContain('拆解已暂停')
  })

  it('换项目时不会显示上个项目的场次或任务', () => {
    const html = render('project-b')
    expect(html).toContain('aria-label="全剧资产库"')
    expect(html).not.toContain('小小修理铺')
    expect(html).not.toContain('拆解已暂停')
  })

  it('离开画布后只保留项目名，避免和 BOT 入口重叠', () => {
    const html = render('project-a', false)
    expect(html).toContain('少年与机器人')
    expect(html).not.toContain('1-3')
    expect(html).not.toContain('全剧资产库')
    expect(html).not.toContain('拆解已暂停')
  })
})

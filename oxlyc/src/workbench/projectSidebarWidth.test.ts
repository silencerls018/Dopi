import { beforeEach, describe, expect, it } from 'vitest'
import { useWorkbenchStore } from './workbenchStore'

describe('left sidebar widths', () => {
  beforeEach(() => {
    useWorkbenchStore.setState({ projectSidebarWidths: {} })
  })

  it('remembers a separate width for every sidebar section', () => {
    const { setProjectSidebarWidth } = useWorkbenchStore.getState()
    setProjectSidebarWidth('asset-library', 640)
    setProjectSidebarWidth('categories', 280)
    setProjectSidebarWidth('prompt-library', 520)

    expect(useWorkbenchStore.getState().projectSidebarWidths).toEqual({
      'asset-library': 640,
      categories: 280,
      'prompt-library': 520,
    })
  })

  it('clamps each section independently to the supported range', () => {
    const { setProjectSidebarWidth } = useWorkbenchStore.getState()
    setProjectSidebarWidth('project-library', 100)
    setProjectSidebarWidth('prompt-library', 900)

    expect(useWorkbenchStore.getState().projectSidebarWidths).toMatchObject({
      'project-library': 240,
      'prompt-library': 720,
    })
  })
})

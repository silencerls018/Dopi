import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '../../src/i18n'
import '../../src/workbench/workbench.css'
import { TaskCenterButton } from '../../src/workbench/taskCenter/TaskCenterButton'
import { useGenerationQueueStore } from '../../src/workbench/generationCanvas/runner/generationQueueStore'
import { setWorkDotPreference } from '../../src/ui/animation/workDotMatrixPreference'
import { setCanvasPerformanceMode } from '../../src/media/canvasPerformanceStore'

// The isolated queue has no workers and cannot submit generation requests.
Object.assign(window, { taskProbe: { queue: useGenerationQueueStore.getState(), setWorkDotPreference, setCanvasPerformanceMode } })
createRoot(document.getElementById('root')!).render(
  <MantineProvider forceColorScheme="dark">
    <div className="workbench-shell"><TaskCenterButton /></div>
  </MantineProvider>,
)

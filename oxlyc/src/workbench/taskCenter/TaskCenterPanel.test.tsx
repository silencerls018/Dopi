import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { TaskCenterPanel } from './TaskCenterPanel'

// Keep the real panel, queue and Suspense. No desktop notifications or generation requests in this test.
vi.mock('@mantine/core', () => ({ Portal: ({ children }: React.PropsWithChildren) => children }))
vi.mock('../../ui/toast', () => ({ toast: vi.fn() }))
const actionsLoaded = vi.hoisted(() => vi.fn())
vi.mock('./taskCenterActions', () => {
  actionsLoaded()
  return { interruptTask: vi.fn(), retryFailedTasks: vi.fn(), retryTask: vi.fn(), revealTaskNode: vi.fn() }
})

it('loads task actions only after opening, shows a closable pending state and reuses the loaded list', async () => {
  const render = (opened: boolean) =>
    renderToStaticMarkup(<TaskCenterPanel opened={opened} findNode={() => undefined} onClose={vi.fn()} />)

  expect(render(false)).toBe('')
  await vi.dynamicImportSettled()
  expect(actionsLoaded).not.toHaveBeenCalled()

  const pending = render(true)
  expect(pending).toContain('role="status"')
  expect(pending).toContain(i18n.t('taskCenter.close'))
  expect(render(false)).toBe('')
  await vi.dynamicImportSettled()
  expect(actionsLoaded).toHaveBeenCalledTimes(1)
  expect(render(false)).toBe('')
  expect(render(true)).toContain(i18n.t('taskCenter.empty.title'))
  expect(actionsLoaded).toHaveBeenCalledTimes(1)
})

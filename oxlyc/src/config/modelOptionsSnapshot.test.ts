import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
vi.mock('../workbench/api/modelCatalogApi', () => ({
  listWorkbenchModelCatalogModels: vi.fn(async () => []),
  listWorkbenchModelCatalogVendors: vi.fn(async () => []),
  getWorkbenchModelCatalogHealth: vi.fn(async () => ({ totalModels: 0, issues: [], byKind: [] })),
}))
import { getCatalogHealth, notifyModelOptionsRefresh, preloadModelOptions } from './modelCatalogCache'
import { useModelOptionsState } from './useModelOptions'
import { listWorkbenchModelCatalogModels } from '../workbench/api/modelCatalogApi'

it('renders a remounted model selector from cache without an empty loading phase, then honors invalidation', async () => {
  notifyModelOptionsRefresh()
  await preloadModelOptions('image')
  await getCatalogHealth()
  function Panel() {
    const state = useModelOptionsState('image')
    return React.createElement('span', null, state.loading ? 'loading' : 'ready')
  }
  expect(renderToStaticMarkup(React.createElement(Panel))).toContain('ready')
  expect(listWorkbenchModelCatalogModels).toHaveBeenCalledOnce()
  notifyModelOptionsRefresh()
  expect(renderToStaticMarkup(React.createElement(Panel))).toContain('loading')
})

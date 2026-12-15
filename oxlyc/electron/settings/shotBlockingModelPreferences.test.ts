import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { IpcRenderer } from 'electron'
import { mutateCatalog, setModelCatalogModelsEnabled, upsertModelCatalogVendor } from '../catalog/catalogStore'
import { createModelCatalogBridge } from '../catalog/preloadBridge'
import { registerModelSettingsIpc } from '../catalog/settingsIpc'
import { assertShotBlockingModelAvailable, getShotBlockingModelPreferences, setShotBlockingModelPreference } from './shotBlockingModelPreferences'

const main = vi.hoisted(() => ({handle:vi.fn()}))
vi.mock('electron', () => ({ipcMain:main, app:{getPath:() => process.env.OXLYC_SETTINGS_DIR}, safeStorage:{isEncryptionAvailable:() => false}}))
const initial = {vendor:'first-shop', modelKey:'shared/model'}
const edit = {vendor:'edit-shop', modelKey:'shared/model'}
let root: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-shot-model-preferences-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', root)
  mutateCatalog(tx => {
    for (const [choice, taskKind] of [[initial,'text_to_image'], [edit,'image_edit']] as const) {
      tx.upsertVendor({key:choice.vendor, name:'同名商家', enabled:true, authType:'none'})
      tx.upsertModel({vendorKey:choice.vendor, modelKey:choice.modelKey, labelZh:'同名模型', kind:'image', enabled:true})
      tx.upsertMapping({id:choice.vendor, vendorKey:choice.vendor, modelKey:choice.modelKey, taskKind, enabled:true,
        create:{method:'POST',path:'/images',body:{prompt:'{{request.prompt}}', ...(taskKind === 'image_edit' && {image:'{{request.params.image_url}}'})}}})
    }
  })
})
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  fs.rmSync(root,{recursive:true,force:true})
})

it('restores exact per-stage identities for a fresh module and a different project, and clears only the chosen phase', async () => {
  expect(getShotBlockingModelPreferences()).toEqual({selected:{},unavailable:{}})
  expect(setShotBlockingModelPreference('initial',initial)).toEqual({selected:{initial},unavailable:{}})
  setShotBlockingModelPreference('edit',edit)
  vi.stubEnv('OXLYC_PROJECTS_DIR',path.join(root,'another-project-root'))
  vi.resetModules()
  const restored = await import('./shotBlockingModelPreferences')
  expect(restored.getShotBlockingModelPreferences()).toEqual({selected:{initial,edit},unavailable:{}})
  expect(restored.setShotBlockingModelPreference('initial',null)).toEqual({selected:{edit},unavailable:{}})
  expect(getShotBlockingModelPreferences()).toEqual({selected:{edit},unavailable:{}})
})

it('checks the exact vendor, model and mode on both save and restore, without choosing a fallback', () => {
  setShotBlockingModelPreference('initial',initial)
  setShotBlockingModelPreference('edit',edit)
  expect(() => setShotBlockingModelPreference('initial',edit)).toThrow('重新选择首图')
  expect(() => assertShotBlockingModelAvailable('edit',{vendor:initial.vendor,modelKey:'同名模型'})).toThrow('重新选择垫图改图')
  expect(() => setShotBlockingModelPreference('edit',{...edit,modelKey:'missing'})).toThrow('重新选择垫图改图')
  expect(getShotBlockingModelPreferences()).toEqual({selected:{initial,edit},unavailable:{}})
  upsertModelCatalogVendor({key:initial.vendor,enabled:false})
  expect(getShotBlockingModelPreferences()).toEqual({selected:{edit},unavailable:{initial}})
  expect(() => setShotBlockingModelPreference('initial',initial)).toThrow('重新选择首图')
  setModelCatalogModelsEnabled([{vendorKey:edit.vendor,modelKey:edit.modelKey,enabled:false}])
  expect(getShotBlockingModelPreferences()).toEqual({selected:{},unavailable:{initial,edit}})
  expect(setShotBlockingModelPreference('edit',null)).toEqual({selected:{},unavailable:{initial}})
})

it('reflects lost edit capability even when both the vendor and the exact model are still enabled', () => {
  setShotBlockingModelPreference('edit',edit)
  mutateCatalog(tx => tx.upsertMapping({id:edit.vendor,vendorKey:edit.vendor,modelKey:edit.modelKey,taskKind:'image_edit',enabled:true,
    create:{method:'POST',path:'/images',body:{prompt:'{{request.prompt}}'}}}))
  expect(getShotBlockingModelPreferences()).toEqual({selected:{},unavailable:{edit}})
  expect(() => assertShotBlockingModelAvailable('edit',edit)).toThrow('重新选择垫图改图')
})

it('persists through desktop API, preload and registered IPC, rejecting invalid phases or incomplete writes', async () => {
  registerModelSettingsIpc(vi.fn())
  const ipc = {invoke:async (channel:string,...args:unknown[]) => {
    const handler = main.handle.mock.calls.find(([id]) => id === channel)![1]
    return handler({},...args)
  }} as IpcRenderer
  const modelCatalog = createModelCatalogBridge(ipc,vi.fn())
  vi.stubGlobal('window',{oxlycDesktop:{modelCatalog}})
  const api = await import('../../src/workbench/api/modelCatalogApi')
  expect(await api.setShotBlockingModelPreference('edit',edit)).toEqual({selected:{edit},unavailable:{}})
  await expect(modelCatalog.setShotBlockingModelPreference('../initial' as 'initial',initial)).rejects.toThrow('阶段')
  await expect(modelCatalog.setShotBlockingModelPreference('edit',undefined as never)).rejects.toThrow('重新选择垫图改图')
  expect(await api.getShotBlockingModelPreferences()).toEqual({selected:{edit},unavailable:{}})
})

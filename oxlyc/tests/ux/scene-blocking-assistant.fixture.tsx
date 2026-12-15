import './canvas-native-assistant.fixture'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { SceneBlockingEntry } from '../../src/workbench/dramaAssets/SceneBlockingEntry'

Object.assign(window.oxlycDesktop!, {
  sceneBlocking: {
    inspect: async () => ({ sceneId: null, record: null, readyA: false, readyB: false }),
    onChanged: () => () => {},
  },
  dramaAssets: { read: async () => ({ revision: 0, document: null }) },
  modelCatalog: {
    listVendors: () => [{ key: 'connected', name: '可用平台', enabled: true, hasApiKey: true },
      { key: 'disabled', name: '未连接平台', enabled: true, hasApiKey: false }],
    listModels: () => ['connected', 'disabled'].map(vendorKey => ({
      vendorKey, modelKey: 'image', enabled: true, labelZh: '测试生图', imageTaskKinds: ['text_to_image'],
    })),
    getShotBlockingModelPreferences: async () => ({ selected: {}, unavailable: {} }),
    setShotBlockingModelPreference: async (phase: string, model: unknown) => ({ selected: { [phase]: model }, unavailable: {} }),
  },
})

const element = document.createElement('div')
element.style.cssText = 'position:fixed;top:8px;left:12px;z-index:20'
document.body.append(element)
createRoot(element).render(<SceneBlockingEntry projectId="native-fixture" canvasId="canvas-one" sceneId="01" eventOnly />)

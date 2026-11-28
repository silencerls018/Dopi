import { defineConfig, mergeConfig } from 'vite'
import { resolve } from 'node:path'
import config from '../../vite.config'

export default defineConfig(async environment => mergeConfig(
  typeof config === 'function' ? await config(environment) : await config,
  { build: { outDir: resolve('.artifacts/minimap-production'), copyPublicDir: false,
      rollupOptions: { input: resolve('tests/ux/canvas-minimap-navigation.fixture.html') } } },
))

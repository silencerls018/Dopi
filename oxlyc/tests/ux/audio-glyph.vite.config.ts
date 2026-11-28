import { defineConfig, mergeConfig } from 'vite'
import base from '../../vite.config'
export default defineConfig(env => mergeConfig(typeof base === 'function' ? base(env) : base, {
  cacheDir: 'node_modules/.vite-audio-glyph',
  optimizeDeps: { noDiscovery: false, entries: ['tests/ux/audio-glyph.fixture.html'], include: ['use-sync-external-store/shim', 'use-sync-external-store/shim/with-selector'] },
}))

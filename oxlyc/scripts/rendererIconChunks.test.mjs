import { resolve } from 'node:path'
import { build, normalizePath } from 'vite'
import { expect, it } from 'vitest'
import { createIconChunks } from './rendererIconChunks'

it('keeps the first screen independent of workbench icons across both import styles', async () => {
  const barrel = normalizePath(resolve('src/vendor/tablerIcons.ts'))
  const library = normalizePath(resolve('src/workbench/OxlycStudioApp.tsx'))
  const output = await build({
    configFile: false,
    logLevel: 'error',
    resolve: { alias: [{ find: /^@tabler\/icons-react$/, replacement: barrel }] },
    plugins: [{
      name: 'icon-chunk-fixture',
      resolveId(id) {
        if (id === 'start' || id === 'editor') return id
        if (id === 'library') return library
      },
      load(id) {
        if (id === 'start') return "window.openLibrary = () => import('library')"
        if (id === library) return `
          import { IconPhoto as Placeholder } from '../vendor/tablerIcons'
          import { Icon360 } from '@tabler/icons-react'
          window.icons = [Placeholder, Icon360]
          window.openEditor = () => import('editor')
        `
        if (id === 'editor') return `
          import { IconPhoto, IconAdjustmentsHorizontal } from '@tabler/icons-react'
          window.buttons = [IconPhoto, IconAdjustmentsHorizontal]
        `
      },
    }],
    build: {
      write: false, modulePreload: false, minify: false,
      rollupOptions: {
        input: 'start', external: ['react'],
        output: { manualChunks: createIconChunks() },
      },
    },
  })
  const chunk = name => output.output.find(item => item.name === name)
  // Rollup lists tree-shaken modules in moduleIds as well, even though they emit zero bytes.
  const rendered = item => item.moduleIds.filter(id => item.modules[id].renderedLength > 0).map(id => id.split('/').pop())
  const early = chunk('library-icons')
  const late = chunk('workbench-icons')
  expect(rendered(early)).toEqual(expect.arrayContaining([
    'IconPhoto.mjs', 'IconView360Arrow.mjs', 'createReactComponent.mjs',
  ]))
  expect(rendered(late)).toEqual(['IconAdjustmentsHorizontal.mjs'])
  expect(early.imports).not.toContain(late.fileName)
  expect(chunk('OxlycStudioApp').imports).not.toContain(late.fileName)
  expect(chunk('editor').imports).toContain(late.fileName)
})

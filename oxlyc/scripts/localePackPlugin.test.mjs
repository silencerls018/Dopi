import { expect, it } from 'vitest'
import { build } from 'vite'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { localePackPlugin } from './localePackPlugin'

it('builds standalone local language packs, keeps English role lookup and switches without reloading', async () => {
  const root = resolve('.tmp')
  mkdirSync(root, { recursive: true })
  const outDir = mkdtempSync(join(root, 'test-locale-'))
  try {
    const result = await build({
      configFile: false,
      plugins: [localePackPlugin()],
      logLevel: 'error',
      build: {
        outDir, copyPublicDir: false, modulePreload: false,
        rollupOptions: {
          input: resolve('src/i18n/index.ts'),
          preserveEntrySignatures: 'strict',
          output: { entryFileNames: 'app.mjs', chunkFileNames: '[name].mjs' },
        },
      },
    })
    const entry = result.output.find(chunk => chunk.isEntry)
    expect(entry.dynamicImports).toHaveLength(2)
    expect(entry.imports).toEqual([])
    expect(entry.moduleIds.some(id => id.endsWith('/src/i18n/resources.ts'))).toBe(false)

    // Fresh Node process so Vitest's own module transformations cannot affect the built JS.
    function run(source) {
      execFileSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict'
      let preference
      globalThis.window = {
        localStorage: { getItem: () => preference, setItem: (_, v) => { preference = v } },
        oxlycDesktop: { i18n: { getSystemLocale: () => 'en-US', setLocale() {} } },
      }
      ${source}
      `], { cwd: outDir, stdio: 'pipe' })
    }

    run(`
      preference = 'zh-CN'
      const { default: i18n } = await import('./app.mjs')
      assert.equal(i18n.t('common.loading'), '加载中')
      assert.equal(i18n.hasResourceBundle('en', 'translation'), false)
    `)
    run(`
      const { default: i18n, setAppLocale } = await import('./app.mjs')
      assert.equal(i18n.t('common.loading'), 'Loading')
      assert.equal(i18n.getResource('zh-CN', 'translation', 'common.loading'), undefined)
      assert.equal(i18n.t('assistantRoles.director.name', { lng: 'zh-CN' }), '导演')
      const pending = setAppLocale('zh-CN')
      await setAppLocale('en')
      await pending
      assert.equal(i18n.language, 'en')
      await setAppLocale('zh-CN')
      assert.equal(i18n.t('common.loading'), '加载中')
      assert.equal(preference, 'zh-CN')
      await setAppLocale('en')
      assert.equal(i18n.t('common.loading'), 'Loading')
    `)

    const english = entry.dynamicImports.find(file => file.includes('locale-en'))
    renameSync(join(outDir, english), join(outDir, 'unavailable.mjs'))
    run(`
      preference = 'en'
      const { default: i18n, setAppLocale } = await import('./app.mjs')
      assert.equal(i18n.t('common.loading'), '加载中')
      assert.equal(preference, 'en')
      await setAppLocale('zh-CN')
      await assert.rejects(setAppLocale('en'))
      assert.equal(i18n.t('common.loading'), '加载中')
      assert.equal(preference, 'zh-CN')
    `)
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
}, 20_000)

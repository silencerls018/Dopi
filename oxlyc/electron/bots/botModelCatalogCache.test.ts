import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { seedBotModelCatalog } from './botModelCatalogCache'

vi.mock('../ai/hermes/hermesHome', () => ({ hermesRoot: () => installation }))
let dir: string, installation: string, project: string, role: string
const file = (dir: string) => path.join(dir, 'models_dev_cache.json')
const config = (dir: string, contents: string) => fs.writeFileSync(path.join(dir, 'config.yaml'), contents)
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-catalog-'))
  installation = path.join(dir, 'installation')
  project = path.join(dir, 'project')
  role = path.join(project, 'profiles', 'gaffer')
  for (const home of [installation, project, role]) {
    fs.mkdirSync(home, { recursive: true })
    config(home, 'display: {language: zh}')
  }
  fs.writeFileSync(file(installation), '{"catalog":{"models":{}}}')
  fs.utimesSync(file(installation), 1700000000, 1700000000)
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

it('seeds independent registry files with the original age and preserves existing project caches', async () => {
  await seedBotModelCatalog(project, 'default')
  await seedBotModelCatalog(project, 'gaffer')
  expect(fs.statSync(file(role)).mtimeMs).toEqual(fs.statSync(file(installation)).mtimeMs)
  fs.writeFileSync(file(role), 'local')
  await seedBotModelCatalog(project, 'gaffer')
  expect(fs.readFileSync(file(role), 'utf8')).toBe('local')
  for (const home of [project, installation]) expect(fs.readFileSync(file(home), 'utf8')).toContain('catalog')
})

it('leaves custom catalogs, missing caches and invalid profiles to the native loader', async () => {
  config(role, 'models_dev: {url: "https://example.org/mirror"}')
  await seedBotModelCatalog(project, 'gaffer')
  expect(fs.existsSync(file(role))).toBe(false)
  await seedBotModelCatalog(project, '../')
  config(installation, 'models_dev: {url: "https://example.org/mirror"}')
  await seedBotModelCatalog(project, 'default')
  expect(fs.existsSync(file(project))).toBe(false)
  fs.unlinkSync(file(installation))
  await seedBotModelCatalog(project, 'default')
  expect(fs.existsSync(file(project))).toBe(false)
})

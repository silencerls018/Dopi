import path from 'node:path'
import { projectDirById } from '../projects/repository'
import { ensureFilmProjectAgentsFile } from '../workspace/projectAgents'
import { hermesActiveProfile } from '../ai/hermes/hermesHome'
import { hermesRuntimeManager } from '../ai/hermes/runtimeManager'
import { existsSync } from 'node:fs'
import { readMcpPort } from '../capabilityCore/lockfile'
import { readToken } from '../capabilityCore/security'
import { ensureProjectBotHome, projectBotHome, projectBotProfileHome } from './projectBotHome'
import { seedBotModelCatalog } from './botModelCatalogCache'

export async function prepareBotWebapp(projectId: string, signal: AbortSignal) {
  const dir = projectDirById(projectId)
  if (!dir) throw new Error('请先打开一个已保存的项目')
  const scope = { id: projectId, dir, storage: path.join(dir, '.oxlyc', 'hermes-bots.json') }
  ensureFilmProjectAgentsFile(dir)
  const cleanup = new AbortController()
  const activeSignal = AbortSignal.any([signal, cleanup.signal])
  const [home, preflight] = await Promise.all([
    ensureProjectBotHome(scope), hermesRuntimeManager.preflightProjectWebapp(projectBotHome(scope), activeSignal),
  ]).catch((error: unknown) => { cleanup.abort(); throw error })
  signal.throwIfAborted()
  const port = readMcpPort(), token = readToken()
  if (!port || !token) throw new Error('Dopi 画布 MCP 服务尚未就绪')
  const active = hermesActiveProfile()
  const profile = existsSync(path.join(projectBotProfileHome(scope, active), 'config.yaml')) ? active : 'default'
  await Promise.all([...new Set(['default', profile])].map(name => seedBotModelCatalog(home, name)))
  signal.throwIfAborted()
  return { home, profile, preflight }
}

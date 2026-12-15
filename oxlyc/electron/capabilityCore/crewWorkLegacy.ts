import fs from 'node:fs'
import path from 'node:path'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import { readState } from './crewDeliveryStore'
import { readSavedHandoff } from './crewHandoff'
import { saveWork, sha256, type CrewWork } from './crewWorkStore'

type LegacyChoice = { scene: string; status?: string; unavailable?: string; workRef?: string; source?: CrewWork['source']; roles?: string[]; createdAt?: string }

/** Expose existing saved work for explicit selection without rewriting its state or guessing the newest run. */
export function legacyWorkChoices(root: string, projectId: string): LegacyChoice[] {
  const base = resolveWorkspaceRelativePath(root, '.oxlyc/crew-deliveries')
  if (!fs.existsSync(base)) return []
  return fs.readdirSync(base).filter(name => /^[a-f0-9]{24}$/.test(name)).flatMap<LegacyChoice>(name => {
    const dir = path.join(base, name)
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'))
      if (raw.scope?.projectId !== projectId) return []
      const state = readState(dir, raw.scope)
      if (!state.handoffId) return []
      const saved = readSavedHandoff(state, dir, state.handoffId)
      const source = saved.sources.director?.payload.handoff?.source
      if (!source || saved.sceneText === undefined) return [{ scene: state.scope.sceneId, status: state.status, unavailable: '历史交接没有可验证的原文；保留旧流程成果，需明确原文后才能开始新的制作' }]
      const sourceOrigin = saved.sources.director?.payload.handoff?.sourceOrigin
      const startLine = sourceOrigin?.startLine ?? source.startLine ?? 1
      const snapshotPath = `.oxlyc/crew-work/sources/${sha256(saved.sceneText)}.txt`
      const file = resolveWorkspaceRelativePath(root, snapshotPath)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      if (!fs.existsSync(file)) fs.writeFileSync(file, saved.sceneText, 'utf8')
      const work: CrewWork = { schema: 'crew-work/v1', scope: state.scope,
        source: { path: sourceOrigin?.path ?? source.path, startLine, endLine: startLine + saved.sceneText.split(/\r?\n/).length - 1 },
        sourceText: saved.sceneText, snapshotPath, sceneLabel: state.scope.sceneId, sources: saved.sources,
        handoffId: state.handoffId, createdAt: state.updatedAt,
        ...(saved.sources.director?.payload.continuityVersion === 1 ? { continuityVersion: 1 as const } : {}),
        ...(saved.sources.director?.payload.coverageVersion === 1 ? { coverageVersion: 1 as const } : {}) }
      return [{ scene: work.sceneLabel, workRef: saveWork(root, work), source: work.source, roles: Object.keys(work.sources), status: state.status, createdAt: work.createdAt }]
    } catch {
      return [{ scene: name, unavailable: '历史交接无法验证，已保留原始资料；不能自动套用其他轮次' }]
    }
  })
}

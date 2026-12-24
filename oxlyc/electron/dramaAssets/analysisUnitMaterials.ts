import { priorDirectory } from '../shared/drama/originalBreakdownMerge'
import { priorWardrobe } from '../shared/drama/wardrobeHistory'
import type { BreakdownUnit } from '../shared/drama/originalBreakdownUnits'
import type { AnalysisTask } from './analysisStore'

const inlineSourceChars = 8000
export const inlineAnalysisMaterialChars = 4000
const unitPrefix = (unit: BreakdownUnit) => `analysis/${unit.id}/`

const directories = {
  confirmedAssets: (task: AnalysisTask) => task.confirmedAssets,
  existingProjectDirectory: (task: AnalysisTask) => task.projectDirectory,
  priorDirectory: (task: AnalysisTask) => priorDirectory(task.raw),
  wardrobeHistory: (task: AnalysisTask) => priorWardrobe(task.raw, task.units[task.completed]?.text ?? ''),
}

/** Keep the existing inline fields for small inputs. Long inputs are read through
 * material on the same persisted task and unit, with the original submit contract. */
export function analysisUnitContent(task: AnalysisTask, unit: BreakdownUnit) {
  const prefix = unitPrefix(unit)
  const paths: string[] = []
  const context: Record<string, unknown> = {}
  for (const [key, get] of Object.entries(directories)) {
    const value = get(task)
    if (value === undefined) continue
    const characters = JSON.stringify(value).length
    if (characters <= inlineAnalysisMaterialChars) context[key] = value
    else {
      const path = prefix + key + '.json'
      paths.push(path)
      context[key + 'Material'] = { path, characters }
    }
  }
  const sourcePath = prefix + 'source.txt'
  const source = unit.text.length <= inlineSourceChars ? { text: unit.text }
    : { textMaterial: { path: sourcePath, characters: unit.text.length } }
  if ('textMaterial' in source) paths.unshift(sourcePath)
  // Some imported scripts place the entire scene on the heading line. Keep
  // that line in the source material instead of repeating it as display text.
  const heading = { heading: unit.label, episode: unit.episode }
  const longHeading = unit.label.length > 512 || unit.episode.length > 512
  if (longHeading) paths.push(prefix + 'headings.json')
  if (task.scope.length > inlineAnalysisMaterialChars) {
    const path = prefix + 'scope.txt'
    paths.push(path)
    context.scope = task.scope.slice(0, 160) + '…'
    context.scopeMaterial = { path, characters: task.scope.length }
  }
  return {
    nextUnit: { unitId: unit.id, ...(longHeading ? {
      heading: unit.label.slice(0, 160), episode: unit.episode.slice(0, 160), headingsMaterial: { path: prefix + 'headings.json' },
    } : heading), ...source },
    context,
    paths,
  }
}

export function readAnalysisUnitMaterial(task: AnalysisTask, path: string): string | undefined {
  const unit = task.units[task.completed]
  if (!unit || !path.startsWith(unitPrefix(unit))) return
  const file = path.slice(unitPrefix(unit).length)
  if (file === 'source.txt') return unit.text
  if (file === 'headings.json') return JSON.stringify({ heading: unit.label, episode: unit.episode })
  if (file === 'scope.txt') return task.scope
  const entry = Object.entries(directories).find(([key]) => key + '.json' === file)
  return entry && JSON.stringify(entry[1](task))
}

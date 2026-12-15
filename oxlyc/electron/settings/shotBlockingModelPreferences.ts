import { asciiControl } from '../shared/textCharacters'
import path from 'node:path'
import { listModelCatalogModels } from '../catalog/catalogStore'
import { isJsonRecord } from '../jsonUtils'
import { readJsonFile, writeJsonFileAtomic } from '../jsonFile'
import type { ShotModelIdentity, ShotModelPhase, ShotModelPreferences } from '../shared/shotBlockingModelChoice'
import { getSettingsRoot } from './settingsRoot'

const phases = ['initial', 'edit'] as const
const taskKinds = {initial:'text_to_image', edit:'image_edit'} as const
const phaseLabels = {initial:'首图', edit:'垫图改图'} as const

function checkPhase(phase: unknown): asserts phase is ShotModelPhase {
  if (phase !== 'initial' && phase !== 'edit') throw new Error('请选择首图或垫图改图阶段。')
}

function identity(value: unknown): ShotModelIdentity | null {
  if (!isJsonRecord(value)) return null
  const key = (v: unknown): v is string => typeof v === 'string' && !!v && v.trim() === v && v.length <= 300 && !asciiControl.test(v)
  return key(value.vendor) && key(value.modelKey) ? {vendor:value.vendor, modelKey:value.modelKey} : null
}

// Independent atomic records keep two windows changing different phases from overwriting one another.
function preferencePath(phase: ShotModelPhase) {
  return path.join(getSettingsRoot(), 'shot-blocking-models', phase + '.json')
}

function readSaved(phase: ShotModelPhase) {
  try {
    return identity(readJsonFile(preferencePath(phase)))
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

function available(phase: ShotModelPhase, choice: ShotModelIdentity) {
  const rows = listModelCatalogModels({vendorKey:choice.vendor, kind:'image', enabled:true, includeImageTaskKinds:true})
  return rows.some(row => row.vendorKey === choice.vendor && row.modelKey === choice.modelKey &&
    row.enabled && row.imageTaskKinds?.includes(taskKinds[phase]))
}

export class UnavailableShotModelError extends Error {}

export function assertShotBlockingModelAvailable(phase: ShotModelPhase, value: unknown): ShotModelIdentity {
  checkPhase(phase)
  const choice = identity(value)
  if (!choice || !available(phase, choice)) throw new UnavailableShotModelError(`请重新选择${phaseLabels[phase]}模型。请选择已连接且支持该阶段的生图模型。`)
  return choice
}

export function getShotBlockingModelPreferences(): ShotModelPreferences {
  const prefs: ShotModelPreferences = {selected:{}, unavailable:{}}
  for (const phase of phases) {
    const saved = readSaved(phase)
    if (saved) (available(phase, saved) ? prefs.selected : prefs.unavailable)[phase] = saved
  }
  return prefs
}

export function setShotBlockingModelPreference(phase: ShotModelPhase, choice: ShotModelIdentity | null): ShotModelPreferences {
  checkPhase(phase)
  const next = choice === null ? null : assertShotBlockingModelAvailable(phase, choice)
  writeJsonFileAtomic(preferencePath(phase), next)
  return getShotBlockingModelPreferences()
}

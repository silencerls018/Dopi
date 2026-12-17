import fs from 'node:fs'
import path from 'node:path'
import { readJsonFile, writeJsonFileAtomic } from '../jsonFile'
import { CATALOG_FILE, getSettingsRoot } from '../runtimePaths'
import type { InterfaceScale, InterfaceScaleState } from '../shared/interfaceScale'

const percentages = [80, 90, 100, 110, 125, 150, 175, 200, 225, 250, 275, 300, 350, 400]
const settingsPath = () => path.join(getSettingsRoot(), 'interface-scale.json')

export function isInterfaceScale(value: unknown): value is InterfaceScale {
  return value === 'system' || (typeof value === 'number' && percentages.includes(value))
}

// Read before the normal startup migrations and model seeding create these files.
export function readInterfaceScale(): Pick<InterfaceScaleState, 'value' | 'showWelcome'> {
  const file = settingsPath()
  if (!fs.existsSync(file)) {
    const existing = [CATALOG_FILE, 'recent-workspaces.json', 'project-location.json', '.writing-skill-seed-v1']
      .some(name => fs.existsSync(path.join(getSettingsRoot(), name)))
    return { value: 'system', showWelcome: !existing }
  }
  try {
    const saved = readJsonFile(file) as { value?: unknown } | null
    if (isInterfaceScale(saved?.value)) return { value: saved.value, showWelcome: false }
  } catch {
    // A damaged preference must never prevent the workbench from opening.
  }
  return { value: 'system', showWelcome: false }
}

export function saveInterfaceScale(value: InterfaceScale): void {
  if (!isInterfaceScale(value)) throw new Error('Invalid interface scale')
  writeJsonFileAtomic(settingsPath(), { value })
}

export function resolveInterfaceScale(
  preference: Pick<InterfaceScaleState, 'value' | 'showWelcome'>,
  scaleFactor: number,
  [width, height]: number[],
  platform = process.platform,
): InterfaceScaleState {
  // macOS Retina reports the backing pixel ratio. macOS already sizes the UI in points.
  const systemPercent = platform === 'darwin' ? 100 : Math.round(scaleFactor * 100)
  // Avoid making the UI smaller than half the native size on a very high DPI display.
  const min = Math.max(80, Math.ceil(systemPercent / 2))
  // Keep the settings and recovery controls reachable in a restored window. Remember the
  // requested size so maximizing or returning to a larger monitor restores it automatically.
  const maxFactor = Math.max(1, Math.min(1.5, width / 960, height / 600))
  const max = Math.floor(systemPercent * maxFactor)
  const { value } = preference
  const choices = percentages.filter(percent =>
    percent === value || (percent >= min && percent <= max && (systemPercent <= 125 || percent % 25 === 0)),
  )
  const appliedPercent = value === 'system' ? systemPercent : Math.min(max, Math.max(min, value))
  return { ...preference, choices, systemPercent, appliedPercent }
}

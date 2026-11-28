import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./OnboardingWizard.tsx', import.meta.url), 'utf8')

describe('OnboardingWizard overlay layering', () => {
  it('renders above SettingsDialog and keeps its dropdown above the modal', () => {
    const modalZ = Number(source.match(/zIndex=\{(\d+)\}/)?.[1])
    const dropdownZ = Number(source.match(/comboboxProps=\{\{ zIndex: (\d+) \}\}/)?.[1])

    expect(modalZ).toBeGreaterThan(9000)
    expect(dropdownZ).toBeGreaterThan(modalZ)
  })
})

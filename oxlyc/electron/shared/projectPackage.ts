export type PackageScope = 'canvas' | 'project'
export type PackageMode = 'media' | 'edit'

export type PackageSummary = {
  count: number
  bytes: number
  files: string[]
  unavailable: number
  stamp: string
}

export type PackagePreview = Record<PackageScope, PackageSummary> & { canvasName: string }
export type PackageSelection = { scope: PackageScope; mode: PackageMode; stamp: string }

export function validPackageSelection(value: unknown): value is PackageSelection {
  const selection = value as Partial<PackageSelection> | null
  return !!selection && (selection.scope === 'canvas' || selection.scope === 'project')
    && (selection.mode === 'media' || selection.mode === 'edit')
    && typeof selection.stamp === 'string' && /^[a-f0-9]{64}$/.test(selection.stamp)
}

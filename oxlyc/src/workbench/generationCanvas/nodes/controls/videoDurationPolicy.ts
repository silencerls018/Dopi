import type { ModelParameterControl } from '../../../../config/modelCatalogMeta'

function isDuration(control: Pick<ModelParameterControl, 'key'> & { binding?: string }): boolean {
  return /(^|_)(duration|duration_seconds|video_duration)$/i.test(control.key) || control.binding === 'durationSeconds'
}

/** Use the selected model's declared bounds for the picker and its default. */
export function enforceVideoDurationControl<T extends ModelParameterControl>(control: T): T {
  const { min, max } = control
  if (!isDuration(control) || typeof min !== 'number' || typeof max !== 'number') return control
  const options = control.options.filter((option) => {
    const value = Number(option.value)
    return !Number.isFinite(value) || (value >= min && value <= max)
  })
  const rawDefault = Number(control.defaultValue)
  const defaultValue = Number.isFinite(rawDefault) ? Math.min(max, Math.max(min, rawDefault)) : control.defaultValue
  return { ...control, options, defaultValue }
}

export function clampVideoDuration(control: ModelParameterControl, value: unknown): unknown {
  if (!isDuration(control) || typeof control.min !== 'number' || typeof control.max !== 'number') return value
  if (value == null || value === '') return value
  const numeric = Number(value)
  return Number.isFinite(numeric) ? Math.min(control.max, Math.max(control.min, numeric)) : value
}

import type { ModelParameterControl } from '../../../../config/modelCatalogMeta'

function isDuration(control: Pick<ModelParameterControl, 'key'> & { binding?: string }): boolean {
  return /(^|_)(duration|duration_seconds|video_duration)$/i.test(control.key) || control.binding === 'durationSeconds'
}

/** Product hard tiers: 15s models allow 5–15s; 30s models allow 6–30s. */
export function enforceVideoDurationControl<T extends ModelParameterControl>(control: T): T {
  if (!isDuration(control) || typeof control.max !== 'number') return control
  const tierMin = control.max <= 15 ? 5 : control.max <= 30 ? 6 : control.min
  if (typeof tierMin !== 'number') return control
  const max = control.max <= 15 ? Math.min(15, control.max) : Math.min(30, control.max)
  const min = Math.min(max, Math.max(tierMin, control.min ?? tierMin))
  const options = control.options.filter((option) => {
    const value = Number(option.value)
    return !Number.isFinite(value) || (value >= min && value <= max)
  })
  const rawDefault = Number(control.defaultValue)
  const defaultValue = Number.isFinite(rawDefault) ? Math.min(max, Math.max(min, rawDefault)) : control.defaultValue
  return { ...control, min, max, options, defaultValue }
}

export function clampVideoDuration(control: ModelParameterControl, value: unknown): unknown {
  const effective = enforceVideoDurationControl(control)
  if (!isDuration(effective) || typeof effective.min !== 'number' || typeof effective.max !== 'number') return value
  const numeric = Number(value)
  return Number.isFinite(numeric) ? Math.min(effective.max, Math.max(effective.min, numeric)) : value
}

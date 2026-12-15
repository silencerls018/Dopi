export type ImageTaskKind = 'text_to_image' | 'image_edit'

type Mode = {
  transportTaskKind?: string
  promptRequired?: boolean
  params?: readonly {key: string; options?: readonly {value: unknown}[]; min?: number; max?: number}[]
  slots: readonly {kind: string; min: number; max: number}[]
}
type Profile = {
  kind: string
  transportTaskKind?: string
  modes: readonly Mode[]
}

export function promptedImageSlot<S extends Mode['slots']>(slots: S, references: number): S[number] | undefined {
  return slots.find(slot => slot.kind === 'image_ref' && slot.min <= references && slot.max >= references &&
    slots.every(other => other === slot || other.min === 0))
}

export function promptedImageMode<P extends Profile>(profile: P, kind: ImageTaskKind, references: number): P['modes'][number] | undefined {
  if (profile.kind !== 'image') return
  return profile.modes.find(mode => {
    if ((mode.transportTaskKind ?? profile.transportTaskKind) !== kind || mode.promptRequired === false) return false
    const count = mode.params?.find(control => control.key === 'count')
    if (count?.options?.length && !count.options.some(option => Number(option.value) === 1)) return false
    if ((count?.min ?? 1) > 1 || (count?.max ?? 1) < 1) return false
    if (kind === 'text_to_image') return mode.slots.every(slot => slot.min === 0)
    return !!promptedImageSlot(mode.slots, references)
  })
}

/** First diagrams need prompt-only generation; edits need to accept one base image. */
export function promptedImageKinds(profile: Profile): ImageTaskKind[] {
  return (['text_to_image', 'image_edit'] as const).filter(kind => promptedImageMode(profile, kind, kind === 'image_edit' ? 1 : 0))
}

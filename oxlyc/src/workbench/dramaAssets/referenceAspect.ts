import { useEffect, useState } from 'react'
import { parseAspectRatioValue } from '../generationCanvas/nodes/aspectRatio'
import { aspectControlChoice, isAspectControl, type DynamicModelControl } from '../generationCanvas/nodes/controls/parameterControlModel'
import { parameterGroup, parameterValue } from '../generationCanvas/nodes/groupedParameterModel'
import { generationControlPatch } from '../generationCanvas/components/generationSettingsModel'

export function isReferenceAspectControl(control: DynamicModelControl) {
  return isAspectControl(control) || parameterGroup(control) === 'ratio' &&
    control.options.some(option => pixelRatio(typeof option === 'string' ? option : String(option.value)) !== undefined)
}

function pixelRatio(text: string) {
  const box = /^(\d+)\s*[x×*]\s*(\d+)$/i.exec(text.trim())
  if (box && Number(box[1]) > 0 && Number(box[2]) > 0) return Number(box[1]) / Number(box[2])
}

/** Compare proportions, not pixel differences. Cropping the long edge costs the same in either orientation. */
export function referenceAspectPatch(controls: DynamicModelControl[], ratio: number, meta: Record<string, unknown>) {
  if (!Number.isFinite(ratio) || ratio <= 0) return {}
  for (const control of controls) {
    if (!isReferenceAspectControl(control)) continue
    const current = parameterValue(control, meta)
    let best: string | undefined
    let distance = Infinity
    for (const option of control.options) {
      const value = typeof option === 'string' ? option : String(option.value)
      const aspect = parseAspectRatioValue(aspectControlChoice(control, value)) ?? pixelRatio(value)
      if (!aspect || !Number.isFinite(aspect)) continue
      // Never replace a normal asset framing with a speculative preset just because it is nearest.
      if (typeof option !== 'string' && 'requestedOnly' in option && option.requestedOnly && ratio !== aspect) continue
      const delta = Math.abs(Math.log(aspect / ratio))
      if (delta < distance || delta === distance && current === value) {
        best = value
        distance = delta
      }
    }
    // Reuse the same vendor-specific key and value as the manual control.
    if (best !== undefined) return generationControlPatch(control, best)
  }
  return {}
}

export function useReferenceAspect(url?: string) {
  const [measured, setMeasured] = useState<{ url: string; ratio: number }>()
  useEffect(() => {
    if (!url) return
    const image = new Image()
    const stop = () => {
      clearTimeout(timer)
      image.onload = image.onerror = null
    }
    const finish = () => {
      stop()
      setMeasured({ url, ratio: image.naturalHeight ? image.naturalWidth / image.naturalHeight : 0 })
    }
    // A missing file or a stalled local media handler must not lock the controls.
    const timer = setTimeout(finish, 3000)
    image.onload = image.onerror = finish
    image.src = url
    return stop
  }, [url])
  return url && measured?.url !== url ? { pending: true, ratio: 0 }
    : { pending: false, ratio: url ? measured?.ratio ?? 0 : 0 }
}

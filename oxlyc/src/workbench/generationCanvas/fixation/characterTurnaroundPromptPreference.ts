import { LEGACY_CHARACTER_TURNAROUND_PROMPTS } from './legacyCharacterTurnaroundPrompts'

const STORAGE_KEY = 'oxlyc.creation-presets.character-turnaround-prompt.v1'

export const DEFAULT_CHARACTER_TURNAROUND_PROMPT = `Create a 9:16 character reference sheet of the subject in the attached image. The lower-left view is cropped from the upper neck to the soles. Place its top edge through the upper third of the neck. The horizontal divider visibly cuts across the neck, with the entire chin, jawline and face outside the panel above the crop. Exactly two faces appear on the sheet, both in the top row.

LAYOUT
Use a 2x2 grid of separately framed views on solid muted slate-gray (#3E4652), with thin dividers. Each view has its own camera distance. Use only the four labels specified below, in small uppercase serif type in narrow strips below the images.

1. Top-left — FACE FRONT
Tight front portrait. The complete head from hair to chin fills 85–90% of the image height above the label. Leave a slim margin above the hair. Label: FACE FRONT.

2. Top-right — FACE SIDE
True side profile at the same scale and eye level. The head fills 85–90% of the image height. Keep the full hairstyle, nose tip and chin inside the frame. Label: FACE SIDE.

3. Bottom-left — BODY FRONT
Front clothing detail, standing straight. At the top center of the image, a short length of neck enters directly from the border and continues down to the neckline. Frame both shoulders, hands, legs and feet; place the soles just above the label. Enlarge this view enough for the upper neck to meet the divider while both feet stay in frame. Label: BODY FRONT.

4. Bottom-right — BACK
Full rear view. Show the complete silhouette from the top of the hair to the soles at about 92% of the image height above the label. Align the soles with those in BODY FRONT. Label: BACK.

REFERENCE
Preserve the reference style, identity, apparent age, skin tone, build, hairstyle and distinctive marks wherever visible. Match the outfit's cut, layers, colors, materials, patterns, footwear and accessories. Infer hidden details conservatively. Use even lighting and a plain background throughout.`

let memoryValue: string | null = null

function resolveSavedPrompt(value: string): string {
  // Older settings could save the built-in default as an override. Upgrade only
  // that exact template; keep independently edited prompts verbatim.
  return LEGACY_CHARACTER_TURNAROUND_PROMPTS.includes(value.trim().replace(/\r\n/g, '\n'))
    ? DEFAULT_CHARACTER_TURNAROUND_PROMPT
    : value
}

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

export function readCharacterTurnaroundPrompt(): string {
  try {
    const stored = storage()?.getItem(STORAGE_KEY)
    if (stored?.trim()) return resolveSavedPrompt(stored)
  } catch {
    // Hardened Electron sessions may block localStorage; use the in-memory value below.
  }
  return memoryValue?.trim() ? resolveSavedPrompt(memoryValue) : DEFAULT_CHARACTER_TURNAROUND_PROMPT
}

export function writeCharacterTurnaroundPrompt(value: string): string {
  const next = resolveSavedPrompt(value.trim())
  if (!next) return readCharacterTurnaroundPrompt()
  memoryValue = next
  try {
    storage()?.setItem(STORAGE_KEY, next)
  } catch {
    // The current session still sees memoryValue when storage is unavailable.
  }
  return next
}

export function resetCharacterTurnaroundPrompt(): string {
  memoryValue = null
  try {
    storage()?.removeItem(STORAGE_KEY)
  } catch {
    // Falling back to the built-in default is enough when storage is unavailable.
  }
  return DEFAULT_CHARACTER_TURNAROUND_PROMPT
}

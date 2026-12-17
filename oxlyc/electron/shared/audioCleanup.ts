export const cleanupSteps = ['music', 'noise', 'reverb'] as const
export const stemSteps = ['instrumental', 'karaoke', 'drums', 'bass'] as const
export type AudioStep = typeof cleanupSteps[number] | typeof stemSteps[number]
export type AudioAction = AudioStep | 'voice'
export type AudioCleanup = { action: AudioAction; previous: AudioStep[] }
export type AudioProgress = {
  phase: 'queued' | 'download' | 'processing' | 'saving'
  step?: AudioStep
  percent?: number
}

export function audioSteps(action: AudioAction): AudioStep[] {
  return action === 'voice' ? ['music', 'noise'] : [action]
}

export function validSteps(value: unknown): value is AudioStep[] {
  if (!Array.isArray(value)) return false
  // Stems come from the mix. Running dialogue cleanup first can discard the target instrument.
  if (value.length === 1 && stemSteps.includes(value[0])) return true
  return value.length <= cleanupSteps.length && value.every(step => cleanupSteps.includes(step))
    && new Set(value).size === value.length
}

export function validCleanup(request: AudioCleanup): boolean {
  return !!request && validSteps(request.previous)
    && validSteps([...request.previous, ...audioSteps(request.action)])
}

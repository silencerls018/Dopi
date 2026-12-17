import type { AudioStep } from '../../shared/audioCleanup'

export type WorkerInput = {
  step: AudioStep
  runtime: string
  modelDir: string
  input: string
  output: string
}

export function pcmFormat(step: AudioStep) {
  return step === 'noise' ? { rate: 48000, channels: 1 } : { rate: 44100, channels: 2 }
}

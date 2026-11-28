import { expect, it } from 'vitest'
import { queueAudioWaveform } from './audioWaveformQueue'

it('serializes decode jobs and continues after a failed clip', async () => {
  const started: number[] = []
  let finish!: () => void
  const first = queueAudioWaveform(async () => { started.push(1); await new Promise<void>(resolve => { finish = resolve }); throw new Error('decode') })
  const failure = expect(first).rejects.toThrow('decode')
  const next = queueAudioWaveform(async () => { started.push(2); return 'ready' })
  await Promise.resolve()
  expect(started).toEqual([1])
  finish()
  await failure
  expect(await next).toBe('ready')
  expect(started).toEqual([1, 2])
})

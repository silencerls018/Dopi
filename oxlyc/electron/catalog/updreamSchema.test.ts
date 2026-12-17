import { describe, expect, it } from 'vitest'
import { prepareUpdreamGeneration, updreamPrompt, updreamReferenceParams } from './updreamArguments'
import { parseUpdreamModels, updreamArchetype, updreamModelKey, type UpdreamModel } from './updreamSchema'

const videoConfig = {
  value: 'sed2-5', label: 'Seedance 2.5', operations: ['text_to_video', 'image_to_video', 'first_last_frame', 'reference_to_video', 'video_edit', 'clip_to_video'],
  aspect_ratios: ['adaptive', '16:9', '9:16'], default_aspect_ratio: '9:16',
  durations: [5, 8, 10], default_duration: 8, supports_auto_duration: true,
  resolutions: ['720p', '1080p'], supports_audio: true, default_audio: false,
  operation_constraints: {
    reference_to_video: {
      images: { min: 0, max: 9 }, videos: { min: 0, max: 3 }, audios: { min: 0, max: 3 },
      conditional_max: { when: 'has_video', images: 4 }, combined_min: { min: 1, media_types: ['images', 'videos'] },
    },
  },
  max_total_references: 12,
}
const video = parseUpdreamModels('video', { type: 'video', models: [videoConfig] })[0]
const prepare = (model: UpdreamModel, params: Record<string, unknown>) =>
  prepareUpdreamGeneration(updreamModelKey(model), { updreamModel: model }, '镜头推进', params)

describe('Updream generated model controls', () => {
  it('only registers available server entries, keeps the advertised modes and exposes the correct reference slots', () => {
    const models = parseUpdreamModels('video', { models: [videoConfig, videoConfig, { value: 'hidden', disabled: true }, { value: 'x', is_local: true }] })
    expect(models).toHaveLength(1)
    const schema = updreamArchetype('updream-video-sed2-5', { updreamModel: models[0] })!
    expect(schema.modes.map(mode => mode.id)).toEqual(['t2v', 'i2v', 'firstlast', 'ref2v', 'video_edit', 'clip2v'])
    expect(schema.modes[3].slots.map(slot => [slot.kind, slot.max])).toEqual([['image_ref', 9], ['video_ref', 3], ['audio_ref', 3]])
    expect(schema.modes[3].fixedParams).toEqual({ updream_mode: 'ref2v' })
    expect(schema.automaticReferenceModeId).toBeUndefined()
    expect(updreamArchetype('another-key', { updreamModel: video })).toBeNull()
    expect(() => parseUpdreamModels('video', { models: [{ value: 'invalid', operations: ['unrecognized'] }] })).toThrow('暂不兼容')
    expect(() => parseUpdreamModels('image', { type: 'video', models: [] })).toThrow('格式')
  })

  it('preserves API types and ignores unadvertised parameters rather than sending raw extras', () => {
    const prepared = prepare(video, { updream_mode: 'ref2v', duration: '-1', skip_billing: true, project_id: 'other', voice_id: 'none' })
    expect(prepared.params).toEqual({ aspect_ratio: '9:16', duration: -1, resolution: '720p', audio: false, generate_type: 't2v' })
    expect(prepare(video, {}).params.duration).toBe(8)
    expect(() => prepare(video, { resolution: '4k' })).toThrow('可用范围')
    expect(() => prepare(video, { duration: '22' })).toThrow('可用范围')
    const limited = parseUpdreamModels('video', [{ ...videoConfig, operations: ['reference_to_video'] }])[0]
    expect(() => prepare(limited, { updream_mode: 'ref2v' })).toThrow('参考素材')
  })

  it('retains first and last frame roles, and checks combined/conditional limits before uploading', () => {
    const { params, refs } = prepare(video, { updream_mode: 'firstlast', updream_first_frame: 'first', updream_last_frame: 'last' })
    expect(updreamReferenceParams(video, params, refs)).toMatchObject({ generate_type: 'firstlast', image: 'first', last_image: 'last' })
    expect(() => prepare(video, { updream_mode: 'firstlast', updream_first_frame: 'first' })).toThrow('尾帧')
    expect(() => prepare(video, { updream_mode: 'ref2v', updream_audio_ref: ['voice'] })).toThrow('至少')
    expect(() => prepare(video, { updream_mode: 'ref2v', updream_video_ref: ['v'], updream_image_ref: ['a', 'b', 'c', 'd', 'e'] })).toThrow('组合')
    expect(() => prepare(video, { updream_mode: 't2v', updream_image_ref: ['a'] })).toThrow('不接受')
    expect(() => prepare(video, { updream_mode: 'video_edit' })).toThrow('参考视频')
  })

  it('does not resurrect other modes’ local references after a canvas mode switch', () => {
    const { refs } = prepare(video, { updream_mode: 'firstlast', updream_first_frame: 'start', updream_last_frame: 'end',
      reference_video_urls: ['unused'], reference_image_urls: ['unrelated'], reference_audio_urls: ['old'] })
    expect(refs).toEqual({ image: ['start', 'end'], video: [], audio: [] })
    expect(prepare(video, { updream_mode: 't2v', first_frame_url: 'old' }).refs.image).toEqual([])
  })

  it('keeps multimedia references in canvas order and uses model-specific prompt markers', () => {
    const { refs, params } = prepare(video, { updream_mode: 'ref2v', updream_image_ref: ['b', 'a'], updream_video_ref: ['v'], updream_audio_ref: ['x'] })
    expect(updreamReferenceParams(video, params, refs)).toMatchObject({ generate_type: 'ref2v', ref_images: ['b', 'a'], ref_videos: ['v'], audio_urls: ['x'] })
    expect(updreamPrompt('@image2 与 @图片1，仿照 @视频1，使用 @音频1', video.key, refs, 'ref2v')).toBe('@图片2 与 @图片1，仿照 <视频1>，使用 <音频1>')
    expect(updreamPrompt('@图片2', 'gpt-image-2', refs, '')).toBe('Image 2:')
  })

  it('maps image quality and reference counts, fixes one output per variant, and supports audio and music separately', () => {
    const image = parseUpdreamModels('image', [{ value: 'gpt-image-2', max_reference_images: 2, ratios: ['1:1'], resolutions: ['2k'], qualities: ['low', 'high'] }])[0]
    const { params, refs } = prepare(image, { reference_images: ['ref'], image_quality: 'high', num_images: 9 })
    expect(updreamReferenceParams(image, params, refs)).toEqual({ image_resolution: '2k', ratio: '1:1', image_quality: 'high', num_images: 1, reference_images: ['ref'] })
    const music = parseUpdreamModels('music', [{ value: 'music-2.6' }])[0]
    expect(music.kind).toBe('audio')
    expect(prepare(music, { lyrics: '向前走' }).params).toEqual({ is_instrumental: false, lyrics: '向前走' })
    expect(() => prepare(music, { lyrics: '向前走', is_instrumental: true })).toThrow('歌词')
    const voice = parseUpdreamModels('audio', { models: [{ value: 'speech-2.8-hd' }], system_voices: [{ voice_id: 'voice', label: '叙述' }] })[0]
    expect(prepare(voice, { speed: '1.2' }).params).toEqual({ voice_id: 'voice', speed: 1.2 })
    expect(() => prepare(voice, { speed: -1 })).toThrow('语速')
    const text = parseUpdreamModels('text', [{ value: 'writer' }])[0]
    expect(updreamArchetype(updreamModelKey(text), { updreamModel: text })).toBeNull()
    expect(() => prepare(text, { reference_images: ['x'] })).toThrow('不接受')
  })
})

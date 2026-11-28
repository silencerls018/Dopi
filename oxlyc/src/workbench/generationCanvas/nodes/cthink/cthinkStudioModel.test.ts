import { describe, expect, it } from 'vitest'
import { mediaSlotsForPreset, outputPaths, resultNodePosition } from './cthinkStudioModel'

describe('C-Think studio model', () => {
  it('does not expose generic media slots to a text-only preset', () => {
    expect(mediaSlotsForPreset({
      name: 'text',
      media_capability: {
        image_slots: ['scene_canvas_image'], max_images: 1,
        video_slots: ['scene_video'], max_videos: 1,
        supported_tasks: ['text_to_image'],
      },
    })).toEqual([])
  })

  it('labels and limits real multi-input slots', () => {
    const slots = mediaSlotsForPreset({
      name: 'r2v',
      media_capability: {
        image_slots: ['scene_canvas_image', 'scene_input_image1'], min_images: 1, max_images: 2,
        video_slots: ['scene_video'], min_videos: 0, max_videos: 1,
        audio_slots: ['scene_audio'], min_audios: 0, max_audios: 1,
        supported_tasks: ['multi_image_to_video', 'video_audio_to_video'],
      },
    })
    expect(slots.map((slot) => [slot.key, slot.label, slot.required])).toEqual([
      ['scene_canvas_image', '主体图片', true],
      ['scene_input_image1', '参考图片 1', false],
      ['scene_video', '主体视频', false],
      ['scene_audio', '主体音频', false],
    ])
  })

  it('collects every returned output once and lays nodes out in rows', () => {
    expect(outputPaths({ assets: [{ output_path: 'a.png' }, { path: 'b.png' }, { path: 'a.png' }] })).toEqual(['a.png', 'b.png'])
    expect(resultNodePosition({ position: { x: 10, y: 20 }, size: { width: 400, height: 300 } }, 3)).toEqual({ x: 498, y: 296 })
  })

  it('treats a SimpAI original path and its cache path as one output', () => {
    expect(outputPaths({
      assets: [{
        output_path: 'D:/outputs/result.jpeg',
        original_output_path: 'D:/outputs/result.jpeg',
        path: 'D:/cache/node.output.hash.jpeg',
      }],
    })).toEqual(['D:/outputs/result.jpeg'])
  })

  it('keeps genuinely separate SimpAI output assets', () => {
    expect(outputPaths({
      assets: [
        { output_path: 'D:/outputs/one.png', path: 'D:/cache/one.png' },
        { output_path: 'D:/outputs/two.png', path: 'D:/cache/two.png' },
      ],
    })).toEqual(['D:/outputs/one.png', 'D:/outputs/two.png'])
  })
})

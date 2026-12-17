import { beforeEach, expect, it, vi } from 'vitest'
import { identicalProjectImages } from '../assets/identicalProjectImages'
import { capabilityVideoCardInput } from './videoCardInput'

vi.mock('../assets/identicalProjectImages', () => ({ identicalProjectImages: vi.fn() }))
vi.mock('../projects/repository', () => ({ projectDirById: () => undefined }))
vi.mock('../dramaAssets/videoAssetDirectory', () => ({ readDramaVideoAssets: () => [] }))

const [a, b, c, diagram, voice] = ['a.png', 'b.png', 'c.png', 'plan.png', 'voice.mp3'].map(name => 'oxlyc-local://asset/p/' + name)
const tag = (url: string) => '@[asset:' + encodeURIComponent(url) + ']'
const compare = vi.mocked(identicalProjectImages)
beforeEach(() => { compare.mockReset().mockResolvedValue([[b, a]]) })

it('preserves the order of the first ordinary file and every prompt occurrence, including separate voice and drawing slots', async () => {
  const prompt = '[素材引用]\n' + [a, b, c, voice, b, diagram].map(tag).join('\n')
  const extras = { referenceImages: [b, c, a], input_urls: [b, c] }
  const result = await capabilityVideoCardInput('p', prompt, 'sixhome', extras, {}, false, [diagram])
  expect(compare).toHaveBeenCalledWith('p', [b, c, a])
  expect(result).toMatchObject({ prompt: '[素材引用]\n@图1\n@图1\n@图2\n@音频1\n@图1\n@图3', extras: {
    referenceImageUrls: [b, c, diagram], referenceImages: [b, c, diagram], input_urls: [b, c, diagram], referenceAudioUrls: [voice],
  } })
  expect(extras).toEqual({ referenceImages: [b, c, a], input_urls: [b, c] })
})

it('handles ordinary arrays without rewriting unstructured parameters or changing the no-op return contract', async () => {
  const extras = { referenceImages: [a, b, c], count: 2 }
  const result = await capabilityVideoCardInput('p', '移动镜头', 'other', extras)
  expect(result).toEqual({ prompt: '移动镜头', hasReferences: true, extras: { referenceImages: [a, c], count: 2 } })
  expect(await capabilityVideoCardInput('p', '移动镜头', 'other', { referenceImages: [a, c] })).toBeUndefined()
})

it('does not collapse the first/last pair or shift authored indices', async () => {
  const extras = { firstFrameUrl: a, lastFrameUrl: b }
  const prompt = '[素材引用]\n' + [a, b].map(tag).join('\n')
  expect(await capabilityVideoCardInput('p', prompt, 'other', extras)).toMatchObject({
    prompt: '[素材引用]\n@image1\n@image2', extras: { ...extras, referenceImages: [a, b] },
  })
  expect(await capabilityVideoCardInput('p', '手写 @图3', 'sixhome', { referenceImages: [a, b, c] })).toBeUndefined()
  expect(await capabilityVideoCardInput('p', '过渡', 'other', { image_urls: [a, b] }, { archetype: { modeId: 'firstlast' } })).toBeUndefined()
  expect(compare).not.toHaveBeenCalled()
})

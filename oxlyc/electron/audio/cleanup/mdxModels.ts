import type { AudioStep } from '../../shared/audioCleanup'

export type MdxStep = Exclude<AudioStep, 'noise'>

// Shapes from the pinned ONNX graphs. FFT and compensation from
// https://github.com/TRvlvr/application_data/blob/main/mdx_model_data/model_data.json
function model(name: string, download: string, bytes: number, digest: string,
  fft: number, bins: number, steps: number, gain: number) {
  const instrument = download.startsWith('kuielab_')
  const repository = instrument ? 'nomadkaraoke/python-audio-separator/releases/download/model-configs'
    : 'TRvlvr/model_repo/releases/download/all_public_uvr_models'
  const mirror = instrument ? 'seanghay/uvr_models' : name === 'HQ3' ? 'Anjok/model-repo' : 'nomadkaraoke/public_uvr_models'
  return {
    name, download, bytes, digest, fft, bins, steps, gain, files: { [download]: digest },
    urls: [
      'https://modelscope.cn/models/pengzhendong/uvr-mdx-net/resolve/a08e65a10d6e95e75d24cc72d4693a3cfbc2822f/' + download,
      'https://modelscope.cn/models/OhMyDearAI/audio-separator-models/resolve/003b3fe175840536239545a4364c6190158e39b8/mdx-net/' + download,
      `https://github.com/${repository}/${download}`, `https://huggingface.co/${mirror}/resolve/main/${download}`,
    ],
  }
}

const hq3 = model('HQ3', 'UVR-MDX-NET-Inst_HQ_3.onnx', 66759214,
  '317554b07fe1ea5279a77f2b1520a41ea4b93432560c4ffd08792c30fddf9adc', 6144, 3072, 256, 1.022)

export const mdxModels = {
  music: hq3,
  instrumental: hq3,
  reverb: model('ReverbHQ', 'Reverb_HQ_By_FoxJoy.onnx', 66780123,
    '233bb5c6aaa365e568659a0a81211746fa881f8f47f82d9e864fce1f7692db80', 6144, 3072, 512, 1.035),
  karaoke: model('Karaoke2', 'UVR_MDXNET_KARA_2.onnx', 52786726,
    'bf32e15105a09c0f7dddd2b67346146334d6f3ecb399ed7638eba2ab07cbf5f4', 5120, 2048, 256, 1.065),
  drums: model('Drums', 'kuielab_a_drums.onnx', 29703204,
    '40f586b7091934dd6f5563f0cba8f14bad57ce88440da1098bf388ea716c2901', 4096, 2048, 512, 1.035),
  bass: model('Bass', 'kuielab_a_bass.onnx', 29703204,
    '0c3e77b9963185b1ea6bb46a4b8924137d9370fc1ccdefec7b1b416ef550dcaa', 16384, 2048, 512, 1.035),
} satisfies Record<MdxStep, ReturnType<typeof model>>

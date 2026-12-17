import type * as Onnx from 'onnxruntime-node'

/** All offsets are in frames. Buffers are interleaved float PCM with zero padding at the boundaries. */
export type CleanupContext = {
  ort: typeof Onnx
  sessionOptions: Onnx.InferenceSession.SessionOptions
  modelDir: string
  frames: number
  read: (startFrame: number, frameCount: number) => Float32Array
  write: (samples: Float32Array) => void
  progress: (fraction: number) => void
}

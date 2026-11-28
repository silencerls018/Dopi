/** Standard canvas aspect ratio and Antigravity's native field describe the same setting. */
export function nativeCanvasParameterValue(key: string, params: Record<string, unknown>): unknown {
  const direct = params[key]
  if (key !== 'native_AspectRatio') return direct
  const standard = params.aspect_ratio ?? params.aspectRatio
  if (direct != null && direct !== '' && standard != null && standard !== '' && direct !== standard) {
    throw new Error('画幅比例参数冲突：画布比例与原生 AspectRatio 不一致，请重新选择比例后生成。')
  }
  return direct ?? standard
}

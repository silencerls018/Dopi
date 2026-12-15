import type { ModelParameterControl } from '../../../config/modelCatalogMeta'

/** 拆分：inline=紧凑 select 前 2 个（去 duration）；drawer=其余。纯函数便于单测。 */
export function splitShotParams(params: readonly ModelParameterControl[]): {
  inline: ModelParameterControl[]
  drawer: ModelParameterControl[]
} {
  const usable = params.filter((p) => p.key !== 'duration')
  const inline = usable.filter((p) => p.type === 'select').slice(0, 2)
  const inlineKeys = new Set(inline.map((p) => p.key))
  const drawer = usable.filter((p) => !inlineKeys.has(p.key))
  return { inline, drawer }
}

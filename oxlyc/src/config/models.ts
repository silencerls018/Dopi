export interface ModelOptionPricingSpec {
  specKey: string
  cost: number
  enabled: boolean
}

export interface ModelOptionPricing {
  cost: number
  enabled: boolean
  specCosts: ReadonlyArray<ModelOptionPricingSpec>
}

export interface ModelOption {
  value: string
  label: string
  vendor?: string
  /** 厂商显示名（catalog vendor.name；自定义中转的 key 是派生串不宜直显）。节点下拉标注用。 */
  vendorName?: string
  modelKey?: string
  modelAlias?: string | null
  meta?: unknown
  pricing?: ModelOptionPricing
}

export type NodeKind =
  | 'text'
  | 'image'
  | 'imageEdit'
  | 'video'
  | 'audio'
  | 'subtitle'
  | 'character'
  | 'model3d'

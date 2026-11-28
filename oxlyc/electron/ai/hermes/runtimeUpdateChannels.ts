export type HermesUpdateChannel = 'stable' | 'latest'

/**
 * OXLYC 已完成接口验收的 Hermes 提交。升级 OXLYC 时由维护者同步推进，
 * 不能自动漂到 main；latest 通道跟随官方 GitHub Releases（产品版本），不跟随 main tip。
 */
export const OXLYC_APPROVED_HERMES = Object.freeze({
  version: '0.23.3',
  sha: 'caafe5389ae585ef77387a962aee05b1bcf17029',
})

export function normalizeHermesUpdateChannel(value: unknown): HermesUpdateChannel {
  return value === 'latest' ? 'latest' : 'stable'
}

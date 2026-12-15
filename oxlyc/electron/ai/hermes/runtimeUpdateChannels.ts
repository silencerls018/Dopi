export type HermesUpdateChannel = 'stable' | 'latest'

/**
 * OXLYC 已完成接口验收的 Hermes 提交。升级 OXLYC 时由维护者同步推进，
 * 不能自动漂到 main；latest 通道跟随官方 GitHub Releases（产品版本），不跟随 main tip。
 */
export const OXLYC_APPROVED_HERMES = Object.freeze({
  version: '1.0.0',
  sha: '2e0157dd930767521e3f9ed1a7f61a7b59a0576d',
})

export function normalizeHermesUpdateChannel(value: unknown): HermesUpdateChannel {
  return value === 'latest' ? 'latest' : 'stable'
}

import { copyTextToClipboard } from '../../utils/copyTextToClipboard'

/** Public support IDs shared by the contact card and existing help surfaces. */
export const AUTHOR_WECHAT = 'lc78lc'
export const AUTHOR_DOUYIN = 'lc78a'

export async function copyAuthorWeChat(): Promise<boolean> {
  try { return await copyTextToClipboard(AUTHOR_WECHAT) }
  catch { return false }
}

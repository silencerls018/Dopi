import { copyTextToClipboard } from '../../utils/copyTextToClipboard'

/** Public support IDs shared by the contact card and existing help surfaces. */
export const AUTHOR_WECHAT = 'lc78lc'
export const AUTHOR_DOUYIN = 'lc78a'
export const CO_CREATOR_WECHAT_NAME = '九十与你'
export const CO_CREATOR_DOUYIN_NAME = '晚风叙歌'
export const CO_CREATOR_DOUYIN = '20186203548'

export async function copyAuthorWeChat(): Promise<boolean> {
  try { return await copyTextToClipboard(AUTHOR_WECHAT) }
  catch { return false }
}

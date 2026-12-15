import { copyTextToClipboard } from '../../utils/copyTextToClipboard'

/** Public support contact, rendered only in About and help/error UI. */
export const AUTHOR_WECHAT = 'lc78lc'

export async function copyAuthorWeChat(): Promise<boolean> {
  try { return await copyTextToClipboard(AUTHOR_WECHAT) }
  catch { return false }
}

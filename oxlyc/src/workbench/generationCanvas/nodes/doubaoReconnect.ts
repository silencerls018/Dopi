import { notifyNativeMediaRefresh } from '../../../config/modelCatalogCache'
import { getDesktopBridge } from '../../../desktop/bridge'
import { isDoubaoMediaVendor, type NativeMediaStatus } from '../../../desktop/nativeMediaBridgeTypes'
import i18n from '../../../i18n'
import { doubaoRuntimeWaitState, isDoubaoDesktopConnectionError } from '../../observability/classifyError'

type Address = { vendorKey: string; modelKey: string }

export function canReconnectDoubao(raw: string, { vendorKey, modelKey }: Address) {
  const vendor = vendorKey || modelKey.split('/')[0]
  return isDoubaoMediaVendor(vendor) && (!modelKey || modelKey.startsWith(vendor + '/'))
    && isDoubaoDesktopConnectionError(raw)
}

// All canvas nodes use the same desktop. Share only the in-flight launch and
// discovery. Check each node's exact model separately against the fresh menu.
let pending: Promise<NativeMediaStatus> | undefined

async function connectAndDiscover() {
  const api = getDesktopBridge()
  if (!api?.nativeCanvas?.login || !api.nativeMedia?.status) throw new Error(i18n.t('generationCommon.error.doubaoDesktopRequired'))
  const opened = await api.nativeCanvas.login('doubao')
  if (!opened.ok) {
    if (opened.error?.includes('豆包本机连接不可用')) throw new Error(i18n.t('generationCommon.error.doubaoTrayExit'))
    throw new Error(opened.error || i18n.t('generationCommon.error.doubaoFailed'))
  }

  // The background page is sometimes ready before the chat page or media
  // menu. Retry read-only discovery only, never login, generation or upload.
  for (let attempt = 0; ; attempt++) {
    const status = await api.nativeMedia.status('doubao', true)
    // The current bridge already waited on its chat page. Only the legacy
    // exception needs a second status read from the renderer.
    const loading = status.capabilities.some(cap =>
      /no Doubao chat page found|豆包本机连接不可用|无法读取豆包生成选项/i.test(cap.reason)
      || doubaoRuntimeWaitState(cap.reason) === 'loading')
    if (!loading || attempt >= 2 || status.capabilities.some(cap => cap.available)) {
      notifyNativeMediaRefresh()
      return status
    }
    await new Promise(resolve => setTimeout(resolve, 750 * (attempt + 1)))
  }
}

export async function reconnectDoubaoMedia({ vendorKey, modelKey }: Address) {
  pending ??= connectAndDiscover().finally(() => { pending = undefined })
  const status = await pending
  const vendor = vendorKey || modelKey.split('/')[0]
  const cap = status.capabilities.find(item => item.vendorKey === vendor)
  if (!cap?.available) {
    if (/豆包本机连接不可用|no Doubao chat page found/i.test(cap?.reason || '')) {
      throw new Error(i18n.t('generationCommon.error.doubaoTrayExit'))
    }
    throw new Error(cap?.reason || i18n.t('generationCommon.error.doubaoFailed'))
  }
  if (!cap.enabled) throw new Error(i18n.t('generationCommon.error.doubaoDisabled'))
  if (!cap.models.some(model => vendor + '/' + model.id === modelKey)) {
    throw new Error(i18n.t('generationCommon.error.doubaoOtherModel'))
  }
}

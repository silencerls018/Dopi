import type { DesktopBridge } from '../../desktop/bridge'
import i18n from '../../i18n'

type Organize = NonNullable<NonNullable<DesktopBridge['assets']>['organize']>

function appLabel(name?: string) {
  switch (name?.toLowerCase()) {
    case 'jianyingpro': return i18n.t('assetLibrary.fileBusy.jianying')
    case 'explorer': return i18n.t('assetLibrary.fileBusy.explorer')
    case 'capcut': return 'CapCut'
    case 'vlc': return 'VLC'
    case 'dopi': return 'Dopi'
    default: return name
  }
}

function busyError(operation: 'rename' | 'move', name?: string) {
  const app = appLabel(name)
  return new Error(app
    ? i18n.t(`assetLibrary.fileBusy.${operation}By`, { app })
    : i18n.t(`assetLibrary.fileBusy.${operation}`))
}

export async function organizeMediaFile(organize: Organize, payload: Parameters<Organize>[0]) {
  let result: Awaited<ReturnType<Organize>>
  try {
    result = await organize(payload)
  } catch (error) {
    // Older desktop bridges may reject with Electron's wrapped filesystem error.
    const message = error instanceof Error ? error.message : String(error)
    if ((error as { code?: string })?.code !== 'EBUSY' && !/(?:^|\s)EBUSY\s*:/i.test(message)) throw error
    throw busyError(/\bunlink\b/.test(message) || (payload.tag !== undefined && !/\brename\b/.test(message)) ? 'move' : 'rename')
  }
  if (result && 'error' in result) throw busyError(result.operation, result.app)
  return result
}

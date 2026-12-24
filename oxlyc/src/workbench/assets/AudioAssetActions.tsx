import React from 'react'
import { IconDots, IconMicrophone } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { uiText } from '../../../electron/i18n/uiText'
import { isCatalogVendorConnected } from '../../../electron/shared/catalogVendorConnection'
import { ELEVENLABS_ORIGIN, ELEVENLABS_VENDOR, type ElevenLabsCloneResult } from '../../../electron/catalog/elevenLabsSchema'
import { DesignModal, DesignButton } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { listWorkbenchModelCatalogVendors } from '../api/modelCatalogApi'
import { VoiceCloneForm } from '../music/VoiceCloneForm'
import { ElevenSpeechStart } from '../music/ElevenSpeechStart'
import { ElevenConnectionBadge } from '../music/ElevenConnectionPanel'
import { captureVoiceTarget, deliverVoiceDraft } from './voiceDraftDelivery'
import { SettingsDialog } from '../settings/SettingsDialog'
import { audioDisplayName, type AssetRef } from './assetTypes'

export function AudioActionsButton({ name, expanded, onOpen }: {
  name: string; expanded: boolean; onOpen: (x: number, y: number) => void
}) {
  const { t } = useTranslation()
  const label = t('assetLibrary.audioActions', { name })
  return <button type="button" className="audio-waveform-actions" title={label} aria-label={label}
    aria-haspopup="menu" aria-expanded={expanded} onClick={event => {
      const rect = event.currentTarget.getBoundingClientRect()
      onOpen(rect.left, rect.bottom + 4)
    }}><IconDots size={18} stroke={2} aria-hidden /></button>
}

export function CloneVoiceMenuItem({ onClick }: { onClick: () => void }) {
  useTranslation()
  return <button type="button" role="menuitem" onClick={onClick}
    className="flex h-9 w-full items-center gap-2 rounded-oxlyc-sm px-2.5 text-left text-caption text-oxlyc-ink hover:bg-oxlyc-ink-05">
    <IconMicrophone size={16} aria-hidden />{uiText('cloneAVoice')}
  </button>
}

// Reading the whole music settings page can start an unrelated account probe.
// Voice creation uses the enabled credential on the official catalog entry.
async function voiceConnection() {
  const bridge = getDesktopBridge()
  if (!bridge?.music?.createVoice) return 'unavailable'
  if (!bridge.modelCatalog?.listVendorsAsync && !bridge.modelCatalog?.listVendors) {
    return (await bridge.music.getSettings()).catalogConnected ? 'ready' : 'setup'
  }
  const vendor = (await listWorkbenchModelCatalogVendors()).find(item => item.key === ELEVENLABS_VENDOR)
  if (!vendor) return 'setup'
  if (!vendor.enabled) return 'enable'
  try {
    if (new URL(vendor.baseUrlHint || ELEVENLABS_ORIGIN).origin !== ELEVENLABS_ORIGIN) return 'enable'
  } catch { return 'enable' }
  return isCatalogVendorConnected(vendor) ? 'ready' : 'setup'
}

export function AssetVoiceCloneDialog({ asset, projectId, onClose }: { asset: AssetRef; projectId: string; onClose: () => void }) {
  const { t } = useTranslation()
  const [settings, setSettings] = React.useState(false)
  const [check, setCheck] = React.useState(0)
  const [connection, setConnection] = React.useState<'checking' | 'failed' | Awaited<ReturnType<typeof voiceConnection>>>('checking')
  const [busy, setBusy] = React.useState(false)
  const [created, setCreated] = React.useState<ElevenLabsCloneResult & {name:string}>()
  const samples = React.useMemo(() => [{ id: asset.id, name: asset.name, url: asset.renderUrl }], [asset])
  React.useEffect(() => {
    if (settings) return
    let active = true
    setConnection('checking')
    void voiceConnection().then(state => {
      if (active) setConnection(state)
    }).catch(() => { if (active) setConnection('failed') })
    return () => { active = false }
  }, [settings, check])

  if (settings) return <SettingsDialog initialTab={connection === 'enable' ? 'models' : 'music'} onClose={() => setSettings(false)} />
  return <DesignModal opened centered size={480} zIndex={10000}
    onClose={() => { if (!busy) onClose() }} closeOnClickOutside={!busy} closeOnEscape={!busy} withCloseButton={!busy}
    title={<span className="inline-flex items-center gap-2"><IconMicrophone size={18} aria-hidden />{uiText('cloneAVoice')} · ElevenLabs</span>}
    onKeyDown={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
    <div className="grid min-w-0 gap-3 text-body-sm" data-canvas-keyboard-lock="true" data-canvas-wheel-lock="true" data-canvas-pointer-lock="true">
      <div className="flex min-w-0 items-center gap-3 rounded-oxlyc bg-oxlyc-ink-05 px-3 py-2">
        <span className="shrink-0 text-caption text-oxlyc-ink-60">{t('assetLibrary.clone.source')}</span>
        <span className="truncate" title={asset.name}>{asset.name}</span>
      </div>
      {connection !== 'ready' && <p role={connection === 'failed' ? 'alert' : 'status'}>{t(`assetLibrary.clone.${connection}`)}</p>}
      {(connection === 'setup' || connection === 'enable') && <DesignButton onClick={() => setSettings(true)}>{t('assetLibrary.clone.connect')}</DesignButton>}
      {connection === 'failed' && <DesignButton onClick={() => setCheck(count => count + 1)}>{t('assetLibrary.clone.retry')}</DesignButton>}
      {connection === 'ready' && !created && <ElevenConnectionBadge />}
      {connection === 'ready' && !created && <VoiceCloneForm connectedSamples={samples} defaultName={audioDisplayName(asset.name).slice(0, 100)}
        fromLibrary onBusyChange={setBusy} onCreated={(result, name) => setCreated({...result, name})} />}
      {created && <>
        <p role="status" className="break-words">{created.message}</p>
        {created.requiresVerification && <a href="https://elevenlabs.io/app/voice-lab" target="_blank" rel="noreferrer"
          className="text-oxlyc-accent underline">{t('assetLibrary.clone.verify')}</a>}
        {!created.requiresVerification && <ElevenSpeechStart intent="create" onBusy={setBusy} prepare={() => {
          const target = captureVoiceTarget(projectId)
          if (!target) throw new Error(uiText('voiceCanvasChanged'))
          return option => {
            deliverVoiceDraft(target, option, {id:created.voiceId, name:created.name})
            onClose()
          }
        }}/>}
        <DesignButton disabled={busy} onClick={onClose}>{t('assetLibrary.clone.done')}</DesignButton>
      </>}
    </div>
  </DesignModal>
}

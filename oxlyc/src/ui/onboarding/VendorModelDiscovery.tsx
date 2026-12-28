import React from 'react'
import { useTranslation } from 'react-i18next'
import { DesignButton, DesignModal } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import type { DesktopProviderAdapterRun } from '../../desktop/bridge'
import { ModelPickerScreen, type PickerModel } from './ModelPickerScreen'
import { isRetiredModelKind } from './modelChipGrouping'
import { AdapterVerificationScreen } from './AdapterVerificationScreen'
import { isAdapterRunTerminal } from './adapterVerificationViewModel'
import { needsDiscoveredModelVerification } from './discoveredModelSelection'
import { ElevenLabsControls } from '../../workbench/music/ElevenLabsControls'
import { IconRefresh } from '@tabler/icons-react'
import { notifyModelOptionsRefresh } from '../../config/modelCatalogCache'

export function VendorModelDiscovery({ vendorKey, vendorName, onChanged, disabled }: {
  vendorKey: string
  vendorName: string
  onChanged: () => void
  disabled?: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const [opened, setOpened] = React.useState(false)
  const [fetching, setFetching] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [candidates, setCandidates] = React.useState<PickerModel[]>([])
  const [message, setMessage] = React.useState('')
  const [nextCursor, setNextCursor] = React.useState<string | undefined>()
  const [run, setRun] = React.useState<DesktopProviderAdapterRun | null>(null)
  const request = React.useRef(0)
  React.useEffect(() => () => { ++request.current }, [])

  const changed = React.useCallback(() => { notifyModelOptionsRefresh('all'); onChanged() }, [onChanged])
  const scan = async (cursor?: string) => {
    const bridge = getDesktopBridge()
    if (!bridge) return
    const token = ++request.current
    setFetching(true)
    setMessage('')
    try {
      const result = await bridge.onboarding.listModels({ vendorKey, ...(cursor ? { cursor } : {}) })
      if (token !== request.current) return
      if (!result.ok) throw new Error(result.error || t('modelSetup.noModelsFetchedHint'))
      const ids = [...new Set(result.models || [])]
      const { kinds } = await bridge.onboarding.guessKinds({ ids })
      if (token !== request.current) return
      const categories = new Map(result.metadata?.map(item => [item.id, item.category]))
      const existing = await (bridge.modelCatalog.listModelsAsync?.() ?? bridge.modelCatalog.listModels()) as Array<{ vendorKey: string; modelKey: string; kind: string }>
      if (token !== request.current) return
      const existingKinds = new Map(existing.filter(model => model.vendorKey === vendorKey).map(model => [model.modelKey, model.kind]))
      const rows = ids.filter(id => !isRetiredModelKind(categories.get(id))).map(id => {
        const category = categories.get(id) === 'chat' ? 'text' : categories.get(id)
        return { id, kind: existingKinds.get(id) || (['text', 'image', 'video', 'audio'].includes(category || '') ? category! : kinds[id] || 'text') }
      })
      setCandidates(previous => cursor ? [...new Map([...previous, ...rows].map(row => [row.id, row])).values()] : rows)
      setNextCursor(result.nextCursor)
      if (!rows.length) setMessage(t('modelSetup.noModelsListedHint'))
    } catch (error) {
      if (token === request.current) setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      if (token === request.current) setFetching(false)
    }
  }

  React.useEffect(() => {
    if (!run || isAdapterRunTerminal(run.stage)) return
    let alive = true
    const timer = window.setInterval(async () => {
      try {
        const result = await getDesktopBridge()?.onboarding.adapterGet({ runId: run.id })
        if (alive && result?.ok && result.run) {
          setRun(result.run)
          if (isAdapterRunTerminal(result.run.stage)) changed()
        }
      } catch (error) {
        if (alive) setMessage(error instanceof Error ? error.message : String(error))
      }
    }, 1000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [run, changed])

  const add = async (selected: PickerModel[], verifyGeneration: boolean) => {
    const bridge = getDesktopBridge()
    if (!bridge || saving) return
    setSaving(true)
    setMessage('')
    try {
      // Existing entries keep their curated adapters; only new entries need compilation.
      const existing = bridge.modelCatalog.listModels() as Array<{ vendorKey: string; modelKey: string; meta?: unknown }>
      const fresh = selected.filter(model => verifyGeneration || needsDiscoveredModelVerification(existing, vendorKey, model.id))
      for (const model of selected.filter(model => !fresh.includes(model))) {
        bridge.modelCatalog.upsertModel({ vendorKey, modelKey: model.id, enabled: true })
      }
      changed()
      if (!fresh.length) { setOpened(false); return }
      const result = await bridge.onboarding.adapterStart({
        vendorKey, vendorName, baseUrl: '', apiKey: '',
        verifyGeneration,
        models: fresh.map(model => ({ modelKey: model.id, kind: model.kind as 'text' | 'image' | 'video' | 'audio' })),
      })
      if (!result.ok || !result.run) throw new Error(result.error || t('modelSetup.noModelsFetchedHint'))
      setRun(result.run)
      changed()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally { setSaving(false) }
  }

  const close = () => { if (!saving) { ++request.current; setFetching(false); setOpened(false) } }
  if (vendorKey === 'elevenlabs') return <ElevenLabsControls disabled={disabled} onChanged={onChanged} />
  return <>
    <DesignButton variant="light" leftSection={<IconRefresh size={14} />} onClick={() => { setOpened(true); if (!run || isAdapterRunTerminal(run.stage)) { setRun(null); setCandidates([]); setNextCursor(undefined); void scan() } }}>
      {t('onboardingProviders.vendorCard.refreshModels')}
    </DesignButton>
    <DesignModal opened={opened} onClose={close} title={vendorName} size="lg" zIndex={9200}>
      {message && <div role="status" className="text-caption text-workbench-danger">{message}</div>}
      {run ? <AdapterVerificationScreen run={run} onClose={close} onBack={() => setRun(null)} /> : <>
        <p className="text-caption text-oxlyc-ink-60">{t('onboardingProviders.vendorCard.scanHint')}</p>
        {(vendorKey === 'kie' || vendorKey === 'replicate') && <p className="text-caption text-oxlyc-ink-40">{t('onboardingProviders.vendorCard.publicCatalogHint')}</p>}
        <fieldset disabled={saving} style={{ border: 0, padding: 0, margin: 0 }}>
          <ModelPickerScreen candidates={candidates} initialSelected={[]} sourceName={vendorName} host=""
            total={candidates.length} fetching={fetching} onRefetch={() => void scan()} onBack={close}
            onLoadMore={nextCursor ? () => void scan(nextCursor) : undefined}
            onConfirm={(selected, verifyGeneration) => void add(selected, verifyGeneration)}
            onResolveKind={async id => (await getDesktopBridge()?.onboarding.guessKinds({ ids: [id] }))?.kinds[id] || 'text'} />
        </fieldset>
      </>}
    </DesignModal>
  </>
}

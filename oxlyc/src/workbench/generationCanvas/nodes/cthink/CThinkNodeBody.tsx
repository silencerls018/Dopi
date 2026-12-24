import { uiText } from '../../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { IconCopy, IconFolderOpen } from '@tabler/icons-react'
import { getDesktopBridge } from '../../../../desktop/bridge'
import type { SimpaiLaunchStatus } from '../../../../desktop/simpaiBridgeTypes'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { useCThinkWindow } from './useCThinkWindow'
import { CThinkTaskError } from './CThinkTaskError'
import { readCThinkRun } from './cthinkRun'
import { CThinkLogo } from '../../../../ui/app-shell/CThinkLogo'
import { cthinkText } from './cthinkText'
import { publishCThinkRunning } from './cthinkPresence'
import { CThinkStudioSession } from './CThinkStudio'

export { CThinkStudioSession }

export default function CThinkNodeBody({ node }: { node: GenerationCanvasNode }) {
  const { t } = useTranslation()
  const bridge = getDesktopBridge()?.simpai
  const studioWindow = useCThinkWindow(node.id)
  const projectId = useProjectCanvasStore(state => state.projectId)
  const run = readCThinkRun(node, projectId)
  const taskNotice = node.status === 'error' || node.status === 'recoverable' || ((node.status ?? 'idle') === 'idle' && !!run)
  const [showServicePanel, setShowServicePanel] = React.useState(false)
  const [installDirInput, setInstallDirInput] = React.useState('')
  const [installLocationError, setInstallLocationError] = React.useState('')
  const [pickingInstallLocation, setPickingInstallLocation] = React.useState(false)
  const [installLocationSaved, setInstallLocationSaved] = React.useState(false)
  const [service, setRawService] = React.useState<SimpaiLaunchStatus>({
    state: 'starting',
    percent: 0,
    message: uiText('detectingCThinkAi'),
  })

  const setService = React.useCallback((value: SimpaiLaunchStatus) => {
    setRawService({
      ...value,
      message: cthinkText(value.message),
      error: value.error ? cthinkText(value.error) : undefined,
    })
    // The node's initial detection must not override a newer successful background probe.
    if (value.state === 'running') publishCThinkRunning(true)
    if (value.state === 'stopping' || value.state === 'stopped') publishCThinkRunning(false)
  }, [])

  React.useEffect(() => {
    let disposed = false
    setShowServicePanel(false)
    if (!bridge) {
      setService({
        state: 'error',
        percent: 0,
        message: uiText('couldNotDetectCThinkAi'),
        error: t('generationCommon.cthinkNotice.noBridge'),
      })
      return () => {
        disposed = true
      }
    }
    void bridge
      .discover({ force: true })
      .then((response) => {
        if (disposed) return
        if (response.ok) {
          setService({ state: 'running', percent: 100, message: uiText('cThinkAiStarted'), baseUrl: response.baseUrl })
          return
        }
        void bridge
          .installLocation()
          .then((location) => {
            if (disposed) return
            if (location.installDir) setInstallDirInput(location.installDir)
            setService({
              state: 'stopped',
              percent: 0,
              message: location.ok ? uiText('cThinkAiIsNotRunning') : uiText('setTheCThinkAiFolder'),
              needsInstallDir: !location.ok,
              installDir: location.installDir,
            })
          })
          .catch((error) => {
            if (disposed) return
            setService({
              state: 'error',
              percent: 0,
              message: uiText('couldNotDetectTheCThinkAiFolder'),
              error: error instanceof Error ? error.message : String(error),
              needsInstallDir: true,
            })
          })
      })
      .catch((error) => {
        if (!disposed)
          setService({ state: 'stopped', percent: 0, message: error instanceof Error ? error.message : String(error) })
      })
    return () => {
      disposed = true
    }
  }, [bridge, setService, taskNotice, t])

  React.useEffect(() => {
    if (
      !bridge ||
      (service.state !== 'starting' && service.state !== 'stopping') ||
      service.message === uiText('detectingCThinkAi')
    )
      return
    const timer = window.setInterval(() => {
      void bridge
        .launchStatus()
        .then(setService)
        .catch((error) => {
          setService({
            state: 'error',
            percent: service.percent,
            message: uiText('cThinkAiFailedToStart'),
            error: error instanceof Error ? error.message : String(error),
          })
        })
    }, 700)
    return () => window.clearInterval(timer)
  }, [bridge, service.message, service.percent, service.state, setService])

  const startSimpai = async () => {
    if (!bridge) return
    setService({ state: 'starting', percent: 1, message: uiText('requestingCThinkAiStartup') })
    try {
      setService(await bridge.launch())
    } catch (error) {
      setService({
        state: 'error',
        percent: 0,
        message: uiText('cThinkAiFailedToStart'),
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const applyInstallLocation = async () => {
    if (!bridge) return
    setInstallLocationError('')
    const result = await bridge.setInstallLocation({ installDir: installDirInput })
    if (!result.ok) {
      setInstallLocationError(result.error || '无法使用该目录')
      return
    }
    setInstallDirInput(result.installDir || installDirInput)
    setService({
      state: 'stopped',
      percent: 0,
      message: uiText('folderSavedCThinkAiCanNowBe'),
      installDir: result.installDir,
    })
  }

  const pickInstallLocation = async () => {
    if (!bridge || pickingInstallLocation) return
    setPickingInstallLocation(true)
    setInstallLocationError('')
    setInstallLocationSaved(false)
    try {
      const result = await bridge.pickInstallLocation()
      if (result.canceled) return
      if (!result.ok) {
        setInstallLocationError(result.error || '所选目录无法使用')
        return
      }
      setInstallDirInput(result.installDir || '')
      setInstallLocationSaved(true)
      setService({
        state: 'stopped',
        percent: 0,
        message: uiText('folderSavedCThinkAiCanNowBe'),
        installDir: result.installDir,
      })
    } catch (error) {
      setInstallLocationError(error instanceof Error ? error.message : String(error))
    } finally {
      setPickingInstallLocation(false)
    }
  }

  const stopSimpai = async () => {
    if (!bridge) return
    studioWindow.dispose()
    setService({ state: 'stopping', percent: 100, message: uiText('stoppingCThinkAi') })
    try {
      setService(await bridge.stop())
    } catch (error) {
      setService({
        state: 'error',
        percent: 100,
        message: uiText('couldNotStopCThinkAi'),
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const serviceReady = service.state === 'running'
  const isChecking = service.state === 'starting' && service.message === uiText('detectingCThinkAi')
  const openStudio = () => studioWindow.open((host, onClose) => (
    <CThinkStudioSession nodeId={node.id} host={host} onClose={onClose} />
  ))
  if (taskNotice && !showServicePanel) {
    const changing = service.state === 'starting' || service.state === 'stopping'
    const message = studioWindow.error || installLocationError || service.error || (
      serviceReady ? undefined : changing ? service.message
        : t(service.needsInstallDir ? 'generationCommon.cthinkNotice.needsDirectory' : 'generationCommon.cthinkNotice.offline')
    )
    return <CThinkTaskError
      key={run?.runId ?? node.error}
      error={node.error}
      runId={run?.runId}
      onOpen={openStudio}
      serviceAction={serviceReady ? 'service' : service.needsInstallDir ? 'directory' : 'start'}
      serviceBusy={!bridge || pickingInstallLocation || changing}
      serviceMessage={message}
      onService={() => {
        if (serviceReady) setShowServicePanel(true)
        else if (service.needsInstallDir) void pickInstallLocation()
        else void startSimpai()
      }}
    />
  }
  const entryLabel = serviceReady
    ? '打开 C-Think AI'
    : service.state === 'starting'
      ? isChecking
        ? '检测 C-Think AI…'
        : '启动 C-Think AI…'
      : service.state === 'stopping'
        ? '正在停止…'
        : service.state === 'error'
          ? service.needsInstallDir
            ? '选择 C-Think AI 目录'
            : '重新启动 C-Think AI'
          : '启动 C-Think AI'
  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center gap-3 overflow-hidden rounded-oxlyc border border-oxlyc-media-accent/20 bg-[radial-gradient(circle_at_50%_42%,rgba(48,99,158,.22),transparent_46%),linear-gradient(145deg,#0b1421,#080b12_64%)] p-5 shadow-[inset_0_1px_rgba(255,255,255,.045)]">
      <div className="pointer-events-none absolute inset-0 opacity-25 [background-image:radial-gradient(circle_at_center,rgba(160,185,220,.32)_1px,transparent_1.2px)] [background-size:22px_22px]" />
      <div className="pointer-events-none absolute left-4 top-5 h-px w-[90px] bg-gradient-to-r from-transparent via-oxlyc-media-accent/55 to-transparent" />
      <div className="pointer-events-none absolute bottom-5 right-4 h-px w-[90px] bg-gradient-to-r from-transparent via-oxlyc-media-accent/55 to-transparent" />
      <div className="relative grid w-full justify-items-center gap-3 text-center">
        <button
          type="button"
          disabled={pickingInstallLocation || service.state === 'starting' || service.state === 'stopping'}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            if (serviceReady) openStudio()
            else if (service.needsInstallDir) void pickInstallLocation()
            else void startSimpai()
          }}
          className="relative flex min-h-[72px] w-[min(268px,calc(100%-36px))] items-center justify-center gap-3.5 rounded-oxlyc-lg border border-oxlyc-media-accent/50 bg-gradient-to-br from-oxlyc-media-action/90 to-oxlyc-media-action-high/80 px-5 text-title font-medium tracking-wide text-oxlyc-media-ink shadow-[0_14px_42px_rgba(22,153,221,.24),inset_0_1px_rgba(255,255,255,.28)] transition-[transform,box-shadow,filter] after:pointer-events-none after:absolute after:inset-[5px] after:rounded-oxlyc after:border after:border-white/15 hover:-translate-y-0.5 hover:brightness-110 hover:shadow-[0_18px_48px_rgba(22,153,221,.32),inset_0_1px_rgba(255,255,255,.3)] disabled:cursor-wait disabled:opacity-65"
        >
          <CThinkLogo size={27} />
          <span>{entryLabel}</span>
        </button>
        <button
          type="button"
          className="nodrag rounded px-2 py-1 text-micro text-white/50 underline-offset-4 hover:text-oxlyc-media-accent hover:underline focus-visible:outline focus-visible:outline-1 focus-visible:outline-oxlyc-media-accent disabled:cursor-not-allowed disabled:opacity-40"
          disabled={!bridge || pickingInstallLocation || serviceReady || service.state === 'starting' || service.state === 'stopping'}
          title={serviceReady ? uiText('stopCThinkAiBeforeChangingItsInstallation') : installDirInput || '选择安装目录，保存后重启软件仍然有效'}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            void pickInstallLocation()
          }}
        >
          {pickingInstallLocation ? uiText('selectingAFolder') : uiText('changeFolder')}
        </button>
        {installLocationSaved ? <span role="status" className="text-micro text-oxlyc-media-accent/70" title={installDirInput}>{uiText('folderSaved')}</span> : null}
        {installLocationError && !service.needsInstallDir ? (
          <p role="alert" className="max-w-full break-words text-micro text-oxlyc-media-danger">{cthinkText(installLocationError)}</p>
        ) : null}
        {service.state === 'starting' ? (
          <div className="w-[min(280px,calc(100%-24px))] rounded-xl border border-oxlyc-media-accent/15 bg-black/45 p-3 text-left backdrop-blur">
            <div className="mb-2 flex items-center justify-between gap-3 text-micro text-white/60">
              <span className="min-w-0 truncate">{service.message}</span>
              <span className="shrink-0 font-mono text-oxlyc-media-accent">{Math.round(service.percent)}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-gradient-to-r from-oxlyc-media-video to-oxlyc-media-action-high transition-[width] duration-500"
                style={{ width: `${service.percent}%` }}
              />
            </div>
          </div>
        ) : null}
        {service.state === 'error' && service.error ? (
          <div className="w-[min(300px,calc(100%-20px))] rounded-xl border border-oxlyc-media-danger/25 bg-oxlyc-media-danger/35 p-3 text-left backdrop-blur">
            <div className="flex items-start gap-2">
              <p className="max-h-16 min-w-0 flex-1 overflow-hidden break-words text-micro leading-4 text-oxlyc-media-danger/80 [overflow-wrap:anywhere]">
                {cthinkText(service.error)}
              </p>
              <button
                type="button"
                className="shrink-0 rounded-lg border border-white/10 p-1.5 text-white/55 hover:bg-white/10 hover:text-white"
                title={uiText('copyErrorDetails')}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation()
                  void navigator.clipboard.writeText(service.error || service.message)
                }}
              >
                <IconCopy size={14} />
              </button>
            </div>
          </div>
        ) : null}
        {service.needsInstallDir ? (
          <div className="w-[min(340px,calc(100%-12px))] rounded-xl border border-oxlyc-media-accent/20 bg-oxlyc-media-surface/90 p-3 text-left shadow-xl backdrop-blur">
            <div className="mb-2 text-xs font-medium text-oxlyc-media-accent">{uiText('cThinkAiInstallationFolderNotFound')}</div>
            <div className="mb-2 text-micro leading-4 text-white/45">
              {uiText('chooseOrPasteTheCompleteLocalAiService')}</div>
            <input
              value={installDirInput}
              onChange={(event) => setInstallDirInput(event.target.value)}
              onPointerDown={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                event.stopPropagation()
                if (event.key === 'Enter') void applyInstallLocation()
              }}
              placeholder={uiText('chooseOrPasteTheLocalAiServiceInstallation')}
              className="h-9 w-full rounded-lg border border-white/15 bg-black/35 px-3 text-micro text-white outline-none placeholder:text-white/25 focus:border-oxlyc-media-accent/55"
            />
            {installLocationError ? (
              <div className="mt-2 break-words text-micro leading-4 text-oxlyc-media-danger [overflow-wrap:anywhere]">
                {cthinkText(installLocationError)}
              </div>
            ) : null}
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                className="flex h-8 items-center justify-center gap-1.5 rounded-lg border border-white/15 text-micro text-white/65 hover:bg-white/10"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation()
                  void pickInstallLocation()
                }}
              >
                <IconFolderOpen size={14} /> {uiText('browseFolders')}</button>
              <button
                type="button"
                className="h-8 rounded-lg border border-oxlyc-media-accent/35 bg-oxlyc-media-accent/10 text-micro text-oxlyc-media-accent hover:bg-oxlyc-media-accent/20"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation()
                  void applyInstallLocation()
                }}
              >
                {uiText('saveFolder')}</button>
            </div>
          </div>
        ) : null}
      </div>
      {taskNotice && <button
        type="button"
        className="absolute left-3 top-3 rounded-lg bg-black/40 px-3 py-1.5 text-xs text-white hover:bg-black/60"
        onPointerDown={event => event.stopPropagation()}
        onClick={event => { event.stopPropagation(); setShowServicePanel(false) }}
      >{t('generationCommon.cthinkNotice.back')}</button>}
      {serviceReady ? (
        <button
          type="button"
          className="absolute bottom-3 right-3 z-10 rounded-lg border border-oxlyc-media-danger/35 bg-oxlyc-media-danger/10 px-3 py-1.5 text-xs font-medium text-oxlyc-media-danger shadow-lg shadow-black/25 backdrop-blur hover:bg-oxlyc-media-danger/20"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            void stopSimpai()
          }}
        >
          {uiText('stop')}</button>
      ) : null}
      {studioWindow.error ? (
        <p role="alert" className="absolute inset-x-3 bottom-14 rounded bg-black/90 p-2 text-xs text-oxlyc-media-danger">
          {studioWindow.error}
        </p>
      ) : null}
    </div>
  )
}

import { uiText } from '../../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import { useEffect, useState } from 'react'
import { IconCheck, IconFolderPlus, IconPlayerPlayFilled } from '@tabler/icons-react'
import type { LocalRuntimeCandidate, LocalRuntimeMode, RuntimeBridge, RuntimeInspection, RuntimeState } from '../../../../../electron/comfyui/runtimeContract'
import ComfyuiStopButton from './ComfyuiStopButton'

export default function ComfyuiLocalSetup({ runtime, inspection, disabled, action, started, refresh }: {
  runtime: RuntimeBridge; inspection: RuntimeInspection; disabled: boolean;
  action: (fn: () => Promise<unknown>) => Promise<void>; started: (state: RuntimeState) => void;
  refresh: () => Promise<void>;
}) {
  useTranslation()
  // Never choose an arbitrary installation when more than one is found.
  const initial = inspection.selectedLocalDirectory || inspection.localInstallation?.directory || (inspection.existingInstallations.length === 1 ? inspection.existingInstallations[0].directory : '')
  const usesLastBinding = initial === inspection.localInstallation?.directory || initial === inspection.localInstallation?.installationRoot
  const [directory, setDirectory] = useState(initial)
  const [python, setPython] = useState('')
  const [candidate, setCandidate] = useState<LocalRuntimeCandidate | null>(null)
  const [identified, setIdentified] = useState('')
  const [mode, setMode] = useState<LocalRuntimeMode>(usesLastBinding ? inspection.localInstallation?.mode || 'auto' : 'auto')
  const [customNodes, setCustomNodes] = useState(usesLastBinding && inspection.localInstallation?.customNodesConfigured ? inspection.localInstallation.customNodes : true)
  useEffect(() => {
    let alive = true
    setCandidate(null); setIdentified(directory.trim() ? '正在识别安装目录…' : '')
    const timer = setTimeout(() => {
      if (!directory.trim()) return
      void runtime.inspectLocal(directory.trim(), python.trim() || undefined).then(value => {
        if (alive) { setCandidate(value); setIdentified('') }
      }).catch(reason => { if (alive) setIdentified((reason as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, '')) })
    }, 250)
    // Path changes invalidate in-flight results, including their associated Python.
    return () => { alive = false; clearTimeout(timer) }
  }, [runtime, directory, python])
  const select = (value: string) => { setDirectory(value); setPython(''); setCandidate(null); setMode('auto'); setCustomNodes(true) }
  const remember = async (value: string, explicitPython?: string) => {
    const saved = await runtime.rememberLocal(value, explicitPython)
    select(value); setCandidate(saved)
    if (explicitPython) setPython(explicitPython)
    // An existing card is already listed. Do not rescan every disk just to change the selection.
    if (!inspection.existingInstallations.some(item => item.directory === value || item.directory === saved.installationRoot)) await refresh()
  }
  const listed = inspection.existingInstallations.some(item => directory === item.directory || candidate?.installationRoot === item.directory)
  const sameInstallServices = candidate ? inspection.services.filter(item => item.owned && item.directory === candidate.directory) : []
  const service = sameInstallServices.find(item => item.customNodes === customNodes) || sameInstallServices[0]
  return <div className="comfyui-setup__panel-content">
    <div className="comfyui-setup__body">
    <div className="comfyui-setup__toolbar"><div><h3>{uiText('chooseAnExistingInstallation')}</h3><small>{uiText('total')}{inspection.existingInstallations.length} {uiText('environmentsManuallyAddedFoldersAreRemembered')}</small></div>
      <button type="button" disabled={disabled} onClick={() => void action(async () => { const value = await runtime.chooseExisting(); if (value) await remember(value) })}><IconFolderPlus size={16} />{uiText('addFolder')}</button>
    </div>
    {inspection.existingInstallations.length > 0 && <div className="comfyui-setup__installations" role="group" aria-label={uiText('detectedLocalInstallations')}>
      {inspection.existingInstallations.map(item => {
        const selected = directory === item.directory || candidate?.installationRoot === item.directory
        return <button key={item.directory} type="button" className="comfyui-setup__installation" disabled={disabled}
          aria-pressed={selected} onClick={() => { if (item.unavailable) select(item.directory); else void action(() => remember(item.directory)) }}>
          <span className="comfyui-setup__selection" aria-hidden="true">{selected && <IconCheck size={13} />}</span>
          <span className="comfyui-setup__card-content"><span className="comfyui-setup__card-heading"><strong>{item.label}</strong><span className={`comfyui-setup__badge${item.python ? '' : ' comfyui-setup__badge--warning'}`}>{item.unavailable ? uiText('folderUnavailable') : item.python ? item.remembered ? uiText('remembered') : uiText('detected') : uiText('pythonMissing')}</span></span><span className="comfyui-setup__path">{item.directory}</span></span>
        </button>
      })}
    </div>}
    {!listed && directory.trim() && <div className="comfyui-setup__installation comfyui-setup__manual-install">
      <span className="comfyui-setup__selection" aria-hidden="true"><IconCheck size={13} /></span><span className="comfyui-setup__card-content"><strong>{candidate?.layout || '手动添加的环境'}</strong><span className="comfyui-setup__path">{directory}</span></span>
    </div>}
    <small>{inspection.discovery?.limited ? uiText('someLocationsHaveNotBeenScanned') : ''}{uiText('addAnInstallationFolderForEnvironmentsNotListed')}</small>
    {(identified || (candidate && !candidate.python)) && <p role="status" className="comfyui-setup__notice">{identified || '未找到配套 Python，请选择完整安装包，或在详情中指定环境。'}</p>}
    {candidate && <div className="comfyui-setup__notice">
      <label className="comfyui-setup__check"><input type="checkbox" checked={customNodes} disabled={disabled} onChange={event => setCustomNodes(event.target.checked)} />{uiText('loadThisEnvironmentSInstalledPlugins')}{candidate.customNodeCount ? uiText('text', { value1: candidate.customNodeCount }) : ''}</label>
      <small>{customNodes ? uiText('loadExistingNodesAndFrontendExtensionsAtStartup') : uiText('coreModeDisablesThirdPartyPluginsWorkflowsThat')}</small>
      {service?.customNodes === false && customNodes && <small>{uiText('theCurrentServiceIsStillInCoreMode')}</small>}
      <small>{uiText('useThisInstallationSPythonModelsAndPlugins')}</small>
    </div>}
    <details className="comfyui-setup__advanced"><summary>{uiText('environmentDetailsAndAdvancedSettings')}</summary>
      <label>{uiText('installationPath')}<div className="comfyui-setup__row"><input aria-label={uiText('existingComfyuiInstallationPath')} value={directory} disabled={disabled} onChange={event => select(event.target.value)} placeholder={uiText('pasteAPortablePackageOrComfyuiFolderPath')} /><button type="button" disabled={disabled || !candidate} onClick={() => void action(() => remember(directory, python.trim() || undefined))}>{uiText('rememberFolder')}</button></div></label>
      <label>{uiText('pythonExecutableOptional')}<div className="comfyui-setup__row">
        <input aria-label={uiText('comfyuiPythonPath')} value={python} disabled={disabled} onChange={event => setPython(event.target.value)} placeholder={uiText('leaveBlankToDetectTheSelectedInstallationS')} />
        <button type="button" disabled={disabled} onClick={() => void action(async () => { const value = await runtime.choosePython(); if (value) setPython(value) })}>{uiText('choosePython')}</button>
      </div></label>
      {candidate?.python && <small className="comfyui-setup__path">{uiText('detected2')}{candidate.python}</small>}
      {candidate?.models.length ? <small className="comfyui-setup__path comfyui-setup__model-paths">{uiText('reusedModelFolders')}{candidate.models.join('；')}</small> : null}
      {candidate?.modelConfigs?.map(file => <small className="comfyui-setup__path" key={file}>{uiText('reusedPathConfiguration')}{file}</small>)}
      {candidate?.customNodePaths?.map(folder => <small className="comfyui-setup__path" key={folder}>{uiText('pluginFolders')}{folder}</small>)}
      {candidate?.pathWarnings?.map(warning => <small role="alert" key={warning}>{warning}</small>)}
      <label>{uiText('localRuntimeMode')}<select aria-label={uiText('localComfyuiRuntimeMode')} value={mode} disabled={disabled} onChange={event => setMode(event.target.value as LocalRuntimeMode)}>
        <option value="auto">{uiText('autoDetectGpuCpuFromTheEnvironment')}</option><option value="cpu">{uiText('cpu')}</option><option value="directml">{uiText('directml')}</option>
      </select></label>
    </details>
    </div>
    <footer className="comfyui-setup__footer"><small>{service ? uiText('serviceRunningClosingTheEditorWillNotStop') : uiText('detectTheEnvironmentAndReuseExistingModels')}</small><div className="comfyui-setup__row">
    {service?.canStop && <ComfyuiStopButton key={service.baseUrl} runtime={runtime} baseUrl={service.baseUrl} disabled={disabled} action={action} refresh={refresh} />}
    <button className="comfyui-setup__primary" type="button" disabled={disabled || !candidate?.python || !directory.trim()} onClick={() => void action(async () => {
      await runtime.rememberLocal(directory.trim(), python.trim() || undefined)
      started(await runtime.useLocal({ directory: directory.trim(), python: python.trim() || undefined, mode, customNodes }))
    })}><IconPlayerPlayFilled size={16} />{service?.customNodes === false && customNodes ? uiText('loadPluginsAndConnect') : uiText('startAndConnect')}</button>
    </div>
    </footer>
  </div>
}

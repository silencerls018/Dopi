import { uiText } from '../../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { IconDownload, IconPlayerPlayFilled } from '@tabler/icons-react'
import type { RuntimeBridge, RuntimeInspection, RuntimeState, RuntimeTarget } from '../../../../../electron/comfyui/runtimeContract'
import ComfyuiStopButton from './ComfyuiStopButton'

const gb = (bytes: number) => (bytes / 1e9).toFixed(2) + ' GB'

export default function ComfyuiDownloadSetup({ runtime, inspection, disabled, action, started, refresh }: {
  runtime: RuntimeBridge; inspection: RuntimeInspection; disabled: boolean;
  action: (fn: () => Promise<unknown>) => Promise<void>; started: (state: RuntimeState) => void;
  refresh: () => Promise<void>;
}) {
  useTranslation()
  const [target, setTarget] = useState<RuntimeTarget>(inspection.recommended)
  const [directory, setDirectory] = useState(inspection.installed?.root || inspection.defaultDirectory)
  const pack = inspection.packages.find(item => item.id === target)
  const service = inspection.services.find(item => item.owned && item.root === inspection.installed?.root)
  return <div className="comfyui-setup__panel-content">
    <div className="comfyui-setup__body">
      <h3>{uiText('managedIndependentlyByOxlyc')}</h3>
      {inspection.installed ? <>
        <div className="comfyui-setup__info-card"><div className="comfyui-setup__card-heading"><strong>{uiText('comfyuiV')}{inspection.installed.version}</strong><span className="comfyui-setup__badge">{uiText('installed')}</span></div><small className="comfyui-setup__path">{inspection.installed.root}</small></div>
        <details className="comfyui-setup__advanced"><summary>{uiText('environmentDetails')}</summary><small className="comfyui-setup__path">{uiText('modelFolders')}{inspection.installed.root}{uiText('dataModels')}</small><small>{uiText('theServiceKeepsRunningAfterClosingTheEditor')}</small></details>
      </> : inspection.supported ? <>
        <p>{uiText('downloadTheMatchingPythonRuntimeAndDependenciesKeep')}</p>
        <label>{uiText('runtimeMode')}<select aria-label={uiText('comfyuiRuntimeMode')} value={target} disabled={disabled} onChange={event => setTarget(event.target.value as RuntimeTarget)}>{inspection.packages.map(item => <option key={item.id} value={item.id}>{item.label}{item.id === inspection.recommended ? uiText('recommended') : ''}</option>)}</select></label>
        <small>{inspection.hardware}</small>
        <label>{uiText('installationFolder')}<div className="comfyui-setup__row"><input aria-label={uiText('comfyuiInstallationFolder')} value={directory} disabled={disabled} onChange={event => setDirectory(event.target.value)} /><button type="button" disabled={disabled} onClick={() => void action(async () => { const chosen = await runtime.chooseDirectory(); if (chosen) setDirectory(chosen) })}>{uiText('chooseFolder')}</button></div></label>
        {pack && <>
          <div className="comfyui-setup__size"><span>{uiText('downloadApproximately')}<strong>{gb(pack.bytes + inspection.pythonBytes)}</strong></span><span>{uiText('reserve')}<strong>{((pack.bytes + pack.installedBytes * 2 + 1024 ** 3) / 1024 ** 3).toFixed(1)} {uiText('gib')}</strong><small>{uiText('excludesModels')}</small></span></div>
          <details className="comfyui-setup__advanced"><summary>{uiText('versionAndDownloadSource')}</summary><small>{uiText('minimaxCompatibleBackend')}{pack.version} · {gb(pack.bytes)}</small><small title={pack.url}>{uiText('sourceCdnHailuoaiCom')}</small><small>{uiText('python31215')}{gb(inspection.pythonBytes)} {uiText('githubAstral')}</small><small>{uiText('minimaxCloudOnlyNodesStillRequireItsAccount')}</small></details>
        </>}
      </> : <p>{uiText('automaticInstallationCurrentlySupportsWindowsX64OtherInstallations')}</p>}
    </div>
    {(inspection.installed || inspection.supported) && <footer className="comfyui-setup__footer"><small>{inspection.installed ? service ? uiText('serviceRunning') : uiText('useTheOxlycIsolatedEnvironment') : uiText('chooseAnEmptyFolderAddModelsYourself')}</small><div className="comfyui-setup__row">
      {service?.canStop && <ComfyuiStopButton key={service.baseUrl} runtime={runtime} baseUrl={service.baseUrl} disabled={disabled} action={action} refresh={refresh} />}
      <button className="comfyui-setup__primary" type="button" disabled={disabled || (!inspection.installed && !directory.trim())} onClick={() => void action(async () => {
        started(await (inspection.installed ? runtime.start() : runtime.install(directory.trim(), target)))
      })}>{inspection.installed ? <IconPlayerPlayFilled size={16} /> : <IconDownload size={16} />}{inspection.installed ? uiText('startAndConnect') : uiText('downloadAndStart')}</button>
    </div></footer>}
  </div>
}

import { uiText } from '../../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { IconCheck, IconPlugConnected, IconRefresh } from '@tabler/icons-react'
import type { RuntimeBridge, RuntimeInspection } from '../../../../../electron/comfyui/runtimeContract'
import ComfyuiStopButton from './ComfyuiStopButton'

export default function ComfyuiServiceSetup({ inspection, address, disabled, action, onUse, runtime, refresh }: {
  inspection: RuntimeInspection; address: string; disabled: boolean;
  action: (fn: () => Promise<unknown>) => Promise<void>; onUse: (baseUrl: string) => Promise<void>;
  runtime: RuntimeBridge; refresh: () => Promise<void>;
}) {
  useTranslation()
  const [manual, setManual] = useState(address)
  const [selected, setSelected] = useState(inspection.services.find(service => service.baseUrl === address)?.baseUrl || (inspection.services.length === 1 ? inspection.services[0].baseUrl : ''))
  const [manualMode, setManualMode] = useState(!inspection.services.length)
  const url = manualMode ? manual.trim() : selected
  const service = inspection.services.find(item => item.baseUrl === url)
  return <div className="comfyui-setup__panel-content">
    <div className="comfyui-setup__body">
      <div className="comfyui-setup__toolbar"><div><h3>{uiText('connectToARunningService')}</h3><small>{uiText('showsRespondingServicesIncludingLocalEnvironmentsStartedBy')}</small></div><div className="comfyui-setup__row"><span className="comfyui-setup__count">{inspection.services.length} {uiText('running')}</span><button type="button" disabled={disabled} onClick={() => void action(refresh)}><IconRefresh size={14} />{uiText('refreshServices')}</button></div></div>
      {inspection.services.length > 0 ? <div className="comfyui-setup__installations" role="group" aria-label={uiText('runningServices')}>
        {inspection.services.map(service => <button type="button" className="comfyui-setup__installation" key={service.baseUrl} disabled={disabled} aria-pressed={!manualMode && selected === service.baseUrl} onClick={() => { setSelected(service.baseUrl); setManualMode(false) }}>
          <span className="comfyui-setup__selection" aria-hidden="true">{!manualMode && selected === service.baseUrl && <IconCheck size={13} />}</span>
          <span className="comfyui-setup__card-content"><span className="comfyui-setup__card-heading"><strong>{service.directory?.includes('.hub') ? uiText('minimaxEnvironment') : service.directory?.includes('SimpAI') ? uiText('simpaiEnvironment') : uiText('comfyuiService')}</strong><span className="comfyui-setup__badge">{service.baseUrl === address ? uiText('currentConnection') : ''}{uiText('running2')}</span></span><span className="comfyui-setup__path">{service.baseUrl} {uiText('v')}{service.version}</span><small>{service.owned ? uiText('managedByOxlycCanBeStoppedHere') : uiText('startedExternallyStopItInTheOriginalApp')}</small>{service.customNodes !== undefined && <small>{service.customNodes ? uiText('loadExistingPlugins') : uiText('coreModePluginsDisabled')}</small>}{service.directory && <small className="comfyui-setup__path">{service.directory}</small>}</span>
        </button>)}
      </div> : <p className="comfyui-setup__notice">{uiText('noRunningServicesFoundEnterAnAddressOr')}</p>}
      <details className="comfyui-setup__advanced" open={manualMode} onToggle={event => setManualMode(event.currentTarget.open)}>
        <summary>{uiText('enterAnAddressManually')}</summary>
        <label>{uiText('serviceUrl')}<input aria-label={uiText('existingComfyuiUrl')} value={manual} disabled={disabled} onChange={event => { setManual(event.target.value); setManualMode(true) }} placeholder={uiText('http1270018188')} /></label>
      </details>
      {service && !service.canStop && <small>{uiText('stopThisServiceInTheAppOrTerminal')}</small>}
      {service?.canStop && <small>{uiText('closingTheEditorKeepsTheServiceRunningExiting')}</small>}
    </div>
    <footer className="comfyui-setup__footer"><small>{uiText('closingTheEditorDoesNotStopTheService')}</small><div className="comfyui-setup__row">{service?.canStop && <ComfyuiStopButton key={service.baseUrl} runtime={runtime} baseUrl={service.baseUrl} disabled={disabled} action={action} refresh={refresh} />}<button className="comfyui-setup__primary" type="button" disabled={disabled || !url || (!manualMode && !service)} onClick={() => void action(() => onUse(url))}><IconPlugConnected size={17} />{uiText('connect')}</button></div></footer>
  </div>
}

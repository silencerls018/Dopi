import { uiText } from '../../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import { useEffect, useState } from 'react'
import { IconFolderOpen, IconUpload } from '@tabler/icons-react'
import type { WorkflowBridge, WorkflowScope, WorkflowStorage } from '../../../../../electron/comfyui/workflowContract'

export default function ComfyuiWorkflowStorage({ bridge, scope, disabled, action, onImport }: {
  bridge: WorkflowBridge; scope: WorkflowScope; disabled: boolean;
  action: (fn: () => Promise<unknown>) => Promise<void>; onImport: () => Promise<void>;
}) {
  useTranslation()
  const [location, setLocation] = useState<WorkflowStorage | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    void bridge.storage(scope).then(value => { if (alive) setLocation(value) }).catch(reason => { if (alive) setError((reason as Error).message) })
    return () => { alive = false }
  }, [bridge, scope])
  return <details className="comfyui-setup__storage"><summary>{uiText('workflowStorageIndependentOfTheEnvironment')}</summary>
    <p>{uiText('myWorkflowsAvailableThroughTheNodeSFolder')}</p>
    <p>{uiText('environmentWorkflowsInTheEditorListsTheSelected')}</p>
    {location && <>
      {location.libraries?.map(source => <small className="comfyui-setup__path" key={source.directory}>{uiText('readFrom')}{source.directory}</small>)}
      <small>{uiText('currentProjectStorage')}</small>
      <small className="comfyui-setup__path">{location.directory}</small>
      <small>{uiText('workflowJsonIsTheCurrentNodeSAutosave')}</small>
      <small>{uiText('draftsFromBeforeASingleWorkflowNodeSwitch')}</small>
    </>}
    {error && <small role="alert">{error}</small>}
    <div className="comfyui-setup__row"><button type="button" disabled={disabled || !location} onClick={() => void action(() => bridge.revealStorage(scope))}><IconFolderOpen size={15} />{uiText('openCurrentNodeFolder')}</button><button type="button" disabled={disabled} onClick={() => void action(onImport)}><IconUpload size={15} />{uiText('importExistingWorkflows')}</button></div>
  </details>
}

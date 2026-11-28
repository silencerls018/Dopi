import type { IpcRenderer } from 'electron';
import type { WorkflowScope } from './workflowContract';
import type { LocalRuntimeRequest, RuntimeTarget } from './runtimeContract';
export function createWorkflowBridge(ipcRenderer: IpcRenderer) {
  const invoke = (name: string, scope: WorkflowScope, argument?: unknown) => ipcRenderer.invoke('oxlyc:comfyui-workflow:' + name, scope, argument);
  return {
    runtime: {
      inspect: (address?: string, rescan?: boolean) => ipcRenderer.invoke('oxlyc:comfyui-runtime:inspect', address, rescan),
      chooseDirectory: () => ipcRenderer.invoke('oxlyc:comfyui-runtime:choose-directory'),
      chooseExisting: () => ipcRenderer.invoke('oxlyc:comfyui-runtime:choose-existing'),
      choosePython: () => ipcRenderer.invoke('oxlyc:comfyui-runtime:choose-python'),
      inspectLocal: (directory: string, python?: string) => ipcRenderer.invoke('oxlyc:comfyui-runtime:inspect-local', directory, python),
      rememberLocal: (directory: string, python?: string) => ipcRenderer.invoke('oxlyc:comfyui-runtime:remember-local', directory, python),
      useLocal: (request?: LocalRuntimeRequest) => ipcRenderer.invoke('oxlyc:comfyui-runtime:use-local', request),
      install: (root: string, target: RuntimeTarget) => ipcRenderer.invoke('oxlyc:comfyui-runtime:install', root, target),
      start: () => ipcRenderer.invoke('oxlyc:comfyui-runtime:start'),
      stop: (baseUrl: string, confirmed?: boolean) => ipcRenderer.invoke('oxlyc:comfyui-runtime:stop', baseUrl, confirmed),
      cancel: () => ipcRenderer.invoke('oxlyc:comfyui-runtime:cancel'),
      state: () => ipcRenderer.invoke('oxlyc:comfyui-runtime:state'),
    },
    read: (scope: WorkflowScope) => invoke('read', scope),
    storage: (scope: WorkflowScope) => invoke('storage', scope),
    revealStorage: (scope: WorkflowScope) => invoke('reveal-storage', scope),
    connect: (scope: WorkflowScope, baseUrl: string) => invoke('connect', scope, baseUrl),
    prepare: (scope: WorkflowScope, operation?: 'open' | 'run') => invoke('prepare', scope, operation),
    startService: (scope: WorkflowScope) => invoke('start-service', scope),
    warm: (scope: WorkflowScope) => invoke('warm', scope),
    detach: (scope: WorkflowScope) => invoke('detach', scope),
    open: (scope: WorkflowScope) => invoke('open', scope), run: (scope: WorkflowScope) => invoke('run', scope),
    cancel: (scope: WorkflowScope, runId: string) => invoke('cancel', scope, runId),
    import: (scope: WorkflowScope) => invoke('import', scope), export: (scope: WorkflowScope) => invoke('export', scope),
    personalLibrary: (scope: WorkflowScope) => invoke('personal-library', scope),
    revealPersonalLibrary: (scope: WorkflowScope) => invoke('reveal-personal-library', scope),
    usePersonalWorkflow: (scope: WorkflowScope, name: string) => invoke('use-personal-workflow', scope, name),
    exportPersonalWorkflow: (scope: WorkflowScope, name: string) => invoke('export-personal-workflow', scope, name),
    refresh: (scope: WorkflowScope) => invoke('refresh', scope),
    clone: (scope: WorkflowScope, source: WorkflowScope) => invoke('clone', scope, source),
    onChanged: (callback: (scope: WorkflowScope) => void) => {
      const listener = (_event: unknown, value: { scope: WorkflowScope }) => callback(value.scope);
      ipcRenderer.on('oxlyc:comfyui-workflow:changed', listener);
      return () => ipcRenderer.removeListener('oxlyc:comfyui-workflow:changed', listener);
    },
  };
}

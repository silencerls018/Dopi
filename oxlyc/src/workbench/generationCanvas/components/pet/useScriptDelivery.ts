import { useEffect, useMemo, useRef, useState } from 'react'
import { getDesktopBridge } from '../../../../desktop/bridge'
import { getLibrarySession } from '../../../dramaAssets/librarySession'
import { getSkillBreakdownTask } from '../../../dramaAssets/skillBreakdownTask'
import { noDelivery, type ScriptDelivery } from './petScriptDelivery'
import { watchScriptDelivery, type ScriptDeliveryInput } from './petScriptDeliveryMonitor'

export type { ScriptCard, ScriptDelivery } from './petScriptDelivery'
export type { ScriptDeliveryInput } from './petScriptDeliveryMonitor'

export function useScriptDelivery({
  projectId, canvasId, taskId, enabled, rewrite, receipt, busy, fresh,
}: ScriptDeliveryInput): ScriptDelivery {
  const scope = useMemo(() => enabled && projectId && canvasId
    ? { projectId, canvasId, taskId, rewrite } : null, [projectId, canvasId, taskId, enabled, rewrite])
  const monitor = useRef<ReturnType<typeof watchScriptDelivery>>(undefined)
  const [snapshot, setSnapshot] = useState<{ scope: typeof scope; delivery: ScriptDelivery }>()
  useEffect(() => {
    if (!scope) return
    const handle = watchScriptDelivery(scope, {
      api: getDesktopBridge()?.dramaAssets,
      session: getLibrarySession(scope.projectId),
      job: getSkillBreakdownTask(scope.projectId),
    }, delivery => setSnapshot({ scope, delivery }))
    monitor.current = handle
    return () => {
      monitor.current = undefined
      handle.dispose()
    }
  }, [scope])
  useEffect(() => { monitor.current?.update({ busy, receipt, fresh }) }, [scope, busy, receipt, fresh])
  return scope && snapshot?.scope === scope ? snapshot.delivery : noDelivery
}

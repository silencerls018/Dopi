import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import type { AssistantArea, AssistantRoleId } from './assistantRoles'
import { crewEventsFromA2a, crewEventsFromTasks, type CrewActivityEvent } from './crewActivityModel'
import { useProjectTaskHistoryState } from '../project/projectTaskHistoryState'

const EMPTY_EVENTS: CrewActivityEvent[] = []

/** Omit roleId only for project-wide side effects such as canvas delivery. */
export function useCrewActivity(projectId: string, area: AssistantArea, roleId?: AssistantRoleId): CrewActivityEvent[] {
  const epoch = useProjectTaskHistoryState((state) => state.epochs[projectId] ?? 0)
  const resetting = useProjectTaskHistoryState((state) => state.resettingProjectId === projectId)
  // A React render for B can still hold A's state before effect cleanup runs.
  // Keep the origin with the snapshot and reject it synchronously at read time.
  const [snapshot, setSnapshot] = React.useState<{
    projectId: string; area: AssistantArea; roleId?: AssistantRoleId; epoch: number; events: CrewActivityEvent[]
  } | null>(null)
  React.useEffect(() => {
    const api = getDesktopBridge()?.kanban
    if (!api || !projectId || resetting) {
      setSnapshot(null)
      return
    }
    let cancelled = false
    let polling = false
    let lastMtime = -2
    const poll = async () => {
      if (cancelled || polling) return
      polling = true
      try {
        const mtime = await api.agentStatusMtime()
        if (cancelled || mtime === lastMtime) return
        const payload = await api.agentStatus(projectId)
        if (cancelled || !payload.ok || epoch !== (useProjectTaskHistoryState.getState().epochs[projectId] ?? 0)) return
        const tasks = payload.agents.flatMap((agent) => agent.tasks.map((task) => ({ ...task, assignee: agent.assignee })))
        const input = { projectId, area, roleId }
        lastMtime = mtime
        const cutoff = useProjectTaskHistoryState.getState().cutoffs[projectId] ?? 0
        setSnapshot({ ...input, epoch, events: [
          ...crewEventsFromTasks(tasks, input),
          ...crewEventsFromA2a(payload.a2aEvents ?? [], input),
        ].filter((event) => !event.kind.startsWith('a2a-') || (event.at < 1_000_000_000_000 ? event.at * 1000 : event.at) > cutoff)
          .sort((a, b) => a.at - b.at) })
      } catch {
        // 看板是旁路可观测能力；读取失败不阻断直接聊天。
      } finally {
        polling = false
      }
    }
    void poll()
    const timer = window.setInterval(poll, 4_000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [area, projectId, roleId, epoch, resetting])
  return !resetting && projectId && snapshot?.epoch === epoch && snapshot?.projectId === projectId && snapshot.area === area && snapshot.roleId === roleId
    ? snapshot.events : EMPTY_EVENTS
}

export type CrewRevisionBridge = {
  resolveScope: (payload: {
    projectId: string
    roleId: string
    userRequest: string
    currentScene: { code: string; title: string; heading: string } | null
  }) => Promise<
    | { ok: true; decision: 'not_applicable' }
    | {
        ok: true
        decision: 'current'
        currentSceneLabel: string
        task?: { taskId: string; label: string; title: string; context: string }
      }
    | {
        ok: true
        decision: 'ambiguous'
        currentSceneLabel: string
        previousTask: { taskId: string; label: string; title: string; context: string }
      }
    | { ok: false; error: string }
  >
  submit: (payload: {
    projectId: string
    originRole: string
    requestId: string
    messageId: string
    sessionId: string
    userRequest: string
    departmentProposal: string
    targetTaskId?: string
  }) => Promise<
    | { ok: true; taskId: string; sourceFinalTaskId?: string; delivery?: 'task_note' }
    | { ok: false; error: string; targets?: Array<{ taskId: string; title: string; status: string }> }
  >
}

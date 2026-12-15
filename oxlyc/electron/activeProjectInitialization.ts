/** Deduplicate project-open work, not explicit settings/task-time refreshes. */
export function createActiveProjectInitialization(initialize: (projectId: string) => boolean | Promise<boolean>) {
  let activeId = ''
  let initialized = false
  let pending: Promise<void> | undefined
  return (projectId: string): void | Promise<void> => {
    const id = projectId.trim()
    if (id !== activeId) {
      activeId = id
      initialized = false
      pending = undefined
    }
    if (!id || initialized || pending) return pending
    // A prior project may finish after a switch, even after switching back.
    const result = initialize(id)
    if (typeof result === 'boolean') {
      initialized = result
      return
    }
    const task = result.then(ok => {
      if (pending === task) initialized = ok
    }).finally(() => {
      if (pending === task) pending = undefined
    })
    pending = task
    return task
  }
}

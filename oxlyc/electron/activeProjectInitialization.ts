/** Deduplicate project-open work, not explicit settings/task-time refreshes. */
export function createActiveProjectInitialization(initialize: (projectId: string) => boolean) {
  let activeId = ''
  let initialized = false
  return (projectId: string): void => {
    const id = projectId.trim()
    if (id !== activeId) {
      activeId = id
      initialized = false
    }
    if (!id || initialized) return
    // Failed initialization remains retryable on the next notification.
    initialized = initialize(id)
  }
}

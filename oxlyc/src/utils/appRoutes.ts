export const STUDIO_PATH = '/studio'

export function buildStudioUrl(projectId?: string | null): string {
  const id = projectId?.trim()
  return id ? `${STUDIO_PATH}?${new URLSearchParams({ projectId: id })}` : STUDIO_PATH
}

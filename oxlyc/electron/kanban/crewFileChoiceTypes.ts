export type CrewFileQuestion = {
  id: string
  projectId: string
  taskId: string
  runId: number
  purpose: string
  createdAt: number
}
export type CrewFileAnswer = {
  projectId: string
  id: string
  choice: 'have' | 'missing' | 'skip'
  location?: string
}

import type { CrewFileQuestion, CrewFileAnswer } from '../../electron/kanban/crewFileChoiceTypes'
export type { CrewFileQuestion, CrewFileAnswer }
export type CrewFileChoiceBridge = {
  list: (projectId: string) => Promise<{ ok: true; questions: CrewFileQuestion[] } | { ok: false; error: string }>
  answer: (answer: CrewFileAnswer) => Promise<{ ok: boolean; error?: string }>
}

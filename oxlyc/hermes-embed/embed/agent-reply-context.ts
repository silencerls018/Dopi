import { createContext } from 'react'

export type AgentReply = { target: string | null; processId: string; deliveryId: string; text: string; failed: boolean }
export type AgentReplyDisplay = { replies: AgentReply[]; retainProcessLog: boolean }
export const AgentReplyContext = createContext<{ messages: Record<string, AgentReplyDisplay>; openProfile?: (profile: string) => void }>({ messages: {} })

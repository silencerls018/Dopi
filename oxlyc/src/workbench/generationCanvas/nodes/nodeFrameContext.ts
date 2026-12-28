import { createContext } from 'react'
import type { GenerationNodeRenderProps } from './registry'

// The first context is shared by all cards, the second changes only for
// individual cards. Neither belongs to the persisted graph.
type RegisterMark = (id: string, element: HTMLElement) => (() => void) | undefined
export const NewNodeRegistration = createContext<RegisterMark | null>(null)
export type NodeFocus = Pick<GenerationNodeRenderProps, 'dimmed' | 'secondHop' | 'appear'>
export const NodeFocusContext = createContext<NodeFocus>({})

import React from 'react'
import { afterCanvasInteraction } from '../components/canvasInteractionQuiet'

/** Selection is immediate; expensive editor mounting waits until the gesture settles. */
export function DeferredInteractionPanel({ children, fallback = null }: { children: React.ReactNode; fallback?: React.ReactNode }): React.JSX.Element | null {
  const [ready, setReady] = React.useState(false)
  React.useEffect(() => afterCanvasInteraction(() => setReady(true)), [])
  return <>{ready ? children : fallback}</>
}

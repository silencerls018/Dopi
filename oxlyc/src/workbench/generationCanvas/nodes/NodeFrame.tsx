import React from 'react'
import { NewNodeHighlight } from '../components/newNodes/NewNodeHighlight'
import { NodeFocusContext } from './nodeFrameContext'

// Selection and the short-lived new-node outline only affect the frame.
// Never re-render the media, prompt or editor subtree just to remove a glow.
type FrameProps = React.ComponentPropsWithoutRef<'article'> & { 'data-node-id': string }

export const NodeFrame = React.forwardRef<HTMLElement, FrameProps>(function NodeFrame({ children, ...props }, ref) {
  const { dimmed, secondHop, appear } = React.useContext(NodeFocusContext)
  return (
    <article
      {...props}
      ref={ref}
      data-selection-dimmed={dimmed ? 'true' : undefined}
      data-selection-second-hop={secondHop || undefined}
    >
      {children}
      {appear && <NewNodeHighlight id={props['data-node-id']} />}
    </article>
  )
})

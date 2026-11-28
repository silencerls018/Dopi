import React from 'react'
import { CreationBotPanel, type CreationPanelProps } from './CreationBotPanel'

/** Creation and BOT mode share the same project-owned native session. */
export default function CreationAiPanel(props: CreationPanelProps = {}): JSX.Element {
  return <CreationBotPanel {...props} />
}

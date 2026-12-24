import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconFeather, IconUsers } from '@tabler/icons-react'
import { CreationBotPanel, type CreationPanelProps } from './CreationBotPanel'
import { DopiWriter } from './writer/DopiWriter'

type Props = CreationPanelProps & {
  projectId: string
  closed: boolean
  asked: number
  crew: boolean
  select: (crew: boolean) => void
}

export function CreationAssistants({ projectId, asked, closed, crew, select, ...props }: Props) {
  const { t } = useTranslation()
  const [visited, setVisited] = React.useState({ writer: false, crew: false })
  React.useEffect(() => {
    if (!closed) setVisited(visits => ({ ...visits, [crew ? 'crew' : 'writer']: true }))
  }, [closed, crew])
  // Preserve pending edits and the existing BOT's native conversation only after a user opened them.
  return <div className={closed ? 'hidden' : 'creation-assistant'} aria-hidden={closed || undefined}>
    <div className="studio-assistant-shell">
      {crew && <div className="studio-assistant-tabs">
        <button aria-pressed={!crew} onClick={() => select(false)}><IconFeather size={16}/>{t('creationAi.studio.writer')}</button>
        <button aria-pressed={crew} onClick={() => select(true)}><IconUsers size={16}/>{t('creationAi.studio.crew')}</button>
      </div>}
      {(visited.writer || (!closed && !crew)) && <div hidden={crew} className="studio-assistant-content">
        <DopiWriter projectId={projectId} asked={asked} onCrew={() => select(true)} onClose={props.onCollapse} activeScene={props.activeScene} useSelection={props.useSelection}/>
      </div>}
      {(visited.crew || (!closed && crew)) && <div hidden={!crew} className="studio-assistant-content">
        <CreationBotPanel {...props}/>
      </div>}
    </div>
  </div>
}

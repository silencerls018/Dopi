import type React from 'react'
import { useTranslation } from 'react-i18next'
import { IconArrowRight, IconCheck, IconLoader2 } from '@tabler/icons-react'
import { OxlycMarkdown } from '../common/OxlycMarkdown'
import type { CrewActivityEvent } from './crewActivityModel'
import { humanReadableCrewSummary } from './crewActivityHumanSummary'

const ROLE_NAME_KEY: Record<string, string> = {
  director: 'assistantRoles.director.name',
  'film-director': 'assistantRoles.director.name',
  screenwriter: 'assistantRoles.screenwriter.name',
  cinematographer: 'assistantRoles.cinematographer.name',
  gaffer: 'assistantRoles.gaffer.name',
  'art-director': 'assistantRoles.artDirector.name',
  'production-designer': 'assistantRoles.artDirector.name',
}

function roleName(roleId: string, t: (key: string) => string): string {
  const key = ROLE_NAME_KEY[roleId]
  return key ? t(key) : roleId
}

export function CrewActivityFeed({
  events,
  renderEventAction,
}: {
  events: readonly CrewActivityEvent[]
  renderEventAction?: (event: CrewActivityEvent) => React.ReactNode
}): JSX.Element | null {
  const { i18n, t } = useTranslation()
  if (!events.length) return null
  return (
    <div className="grid min-w-0 max-w-full gap-2" data-crew-activity="true">
      {events.map((event) => {
        const working = event.kind === 'assignment' && !['done', 'archived'].includes(event.status)
        const fromName = roleName(event.fromRoleId, t)
        const toName = roleName(event.toRoleId, t)
        const humanSummary = humanReadableCrewSummary(event, {
          from: fromName,
          to: toName,
          language: i18n.resolvedLanguage,
        })
        return (
          <div key={event.id} className="min-w-0 max-w-full overflow-hidden rounded-oxlyc border border-oxlyc-line-soft bg-oxlyc-ink-05 px-3 py-2.5">
            <div className="mb-1 flex items-center gap-1.5 text-caption text-oxlyc-ink-60">
              {working ? <IconLoader2 size={12} className="animate-spin text-oxlyc-accent" /> : <IconCheck size={12} className="text-workbench-success" />}
              <span className="whitespace-nowrap font-medium text-oxlyc-ink">{t(`crewActivity.${event.kind}`)}</span>
              <span className="whitespace-nowrap">{fromName}</span>
              <IconArrowRight size={12} />
              <span className="whitespace-nowrap">{toName}</span>
            </div>
            <div className="mb-1.5 truncate text-micro text-oxlyc-ink-40">{event.title}</div>
            <OxlycMarkdown compact>{event.content}</OxlycMarkdown>
            <div className="mt-2 rounded-md border border-oxlyc-line-soft bg-oxlyc-paper px-2.5 py-2 text-body-sm leading-relaxed text-oxlyc-ink-80" data-human-readable-crew-summary="true">
              <div className="mb-0.5 text-micro font-medium text-oxlyc-accent">{t('crewActivity.humanReadable')}</div>
              <div className="grid min-w-0 gap-2.5 [overflow-wrap:anywhere]">
                {humanSummary.split(/\n{2,}/).map((paragraph, index) => (
                  <p key={`${event.id}:human:${index}`} className="m-0 whitespace-pre-wrap">{paragraph}</p>
                ))}
              </div>
            </div>
            {renderEventAction?.(event)}
          </div>
        )
      })}
    </div>
  )
}

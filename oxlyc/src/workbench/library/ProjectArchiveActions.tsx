import { useState } from 'react'
import { IconFileZip } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { ActionCard } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { toast } from '../../ui/toast'
import type { LocalProjectSummary } from './localProjectStore'

export function ProjectArchiveButton({ project, onChoose }: {
  project: LocalProjectSummary
  onChoose: (project: LocalProjectSummary) => void
}) {
  const { t } = useTranslation()
  const workspace = getDesktopBridge()?.workspace
  if (!workspace?.previewArchive || !workspace.exportArchive || project.missing) return null
  return <button type="button" className="library-export-project" aria-haspopup="dialog"
    aria-label={t('library.archiveNamedProject', { name: project.name })}
    title={t('library.archiveProjectHint')}
    onClick={event => { event.stopPropagation(); onChoose(project) }}>
    <IconFileZip size={16} stroke={1.6} aria-hidden="true" />
    {t('library.archiveProject')}
  </button>
}

export function OpenProjectArchiveCard({ onOpen }: { onOpen: (projectId: string) => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const openArchive = getDesktopBridge()?.workspace?.openArchive
  if (!openArchive) return null

  const open = async () => {
    setBusy(true)
    try {
      const project = await openArchive()
      if (project) onOpen(project.id)
    } catch (error) {
      toast(error instanceof Error ? error.message : t('library.archiveOpenFailed'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return <ActionCard className="library-start-card library-start-card--folder library-start-card--archive"
    icon={<IconFileZip size={23} stroke={1.5} />}
    title={t('library.openArchive')} description={t('library.openArchiveDescription')}
    actionLabel={t(busy ? 'library.openingArchive' : 'library.chooseArchive')}
    disabled={busy} aria-busy={busy} aria-label={t('library.openArchive')} onClick={() => void open()} />
}

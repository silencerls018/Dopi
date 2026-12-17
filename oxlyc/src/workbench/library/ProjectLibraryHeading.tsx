import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../design/actions'
import { OxlycLogoMark, OxlycWordmark } from '../../design/identity'
import { DotMatrixIcon } from '../../ui/app-shell/DotMatrixIcon'
import './projectLibrary.css'

/** 品牌保持紧凑，页面标题和说明独立排版。 */
export function ProjectLibraryHeading({ onOpenSettings }: { onOpenSettings?: () => void }): JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="oxlyc-library-heading">
      <div className="oxlyc-library-heading__brand">
        <OxlycLogoMark size={28} />
        <OxlycWordmark fontSize={20} />
        <span className="oxlyc-library-heading__divider" aria-hidden="true" />
        <span className="oxlyc-library-heading__eyebrow">{t('library.workspaceLabel')}</span>
        {onOpenSettings && (
          <WorkbenchButton className="ml-2" onClick={onOpenSettings}>
            <DotMatrixIcon name="settings" size={16} />
            {t('settings.title')}
          </WorkbenchButton>
        )}
      </div>
      <h1 className="oxlyc-library-heading__title">{t('library.wordmarkSuffix')}</h1>
      <p className="oxlyc-library-heading__description">{t('library.workspaceDescription')}</p>
    </div>
  )
}

import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../design/actions'
import { OxlycBrand } from '../../design/identity'
import { DotMatrixIcon } from '../../ui/app-shell/DotMatrixIcon'
import './projectLibrary.css'

export function ProjectLibraryHeading({ onOpenSettings }: { onOpenSettings?: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="oxlyc-library-heading">
      <h1 className="oxlyc-library-heading__title">{t('library.wordmarkSuffix')}</h1>
      <div className="oxlyc-library-heading__description">
        <OxlycBrand markSize={26} wordSize={18} />
      </div>
      {onOpenSettings && (
        <WorkbenchButton className="library-settings" onClick={onOpenSettings}>
          <DotMatrixIcon name="settings" size={16} />
          {t('settings.title')}
        </WorkbenchButton>
      )}
    </div>
  )
}

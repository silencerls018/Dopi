import { useTranslation } from 'react-i18next'
import { OxlycLogoMark, OxlycWordmark } from '../../design/identity'
import './projectLibrary.css'

/** 品牌保持紧凑，页面标题和说明独立排版。 */
export function ProjectLibraryHeading(): JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="oxlyc-library-heading">
      <div className="oxlyc-library-heading__brand">
        <OxlycLogoMark size={28} />
        <OxlycWordmark fontSize={20} />
        <span className="oxlyc-library-heading__divider" aria-hidden="true" />
        <span className="oxlyc-library-heading__eyebrow">{t('library.workspaceLabel')}</span>
      </div>
      <h1 className="oxlyc-library-heading__title">{t('library.wordmarkSuffix')}</h1>
      <p className="oxlyc-library-heading__description">{t('library.workspaceDescription')}</p>
    </div>
  )
}

import React from 'react'
import { useTranslation } from 'react-i18next'
import { lazyWithChunkBoundary } from '../../ui/chunkBoundary'

const ModelCatalog = lazyWithChunkBoundary('模型接入设置', () => import('../../ui/onboarding/OnboardingDrawer').then(module => ({ default: module.OnboardingDrawer })))

export function ModelApiSettingsSection(): React.JSX.Element {
  const { t } = useTranslation()
  return <div data-settings-section="model-api" className="model-api-settings">
    <section className="model-api-catalog" aria-labelledby="settings-model-catalog-title">
      <h2 id="settings-model-catalog-title" className="sr-only">{t('settings.connections.providers')}</h2>
      <React.Suspense fallback={<div role="status" className="p-5 text-caption text-oxlyc-ink-60">{t('onboardingProviders.drawer.loading')}</div>}><ModelCatalog includeLibtv={false} presentation="settings" /></React.Suspense>
    </section>
  </div>
}

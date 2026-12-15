import React from 'react'
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { OxlycLoadingMark } from './design'
import { STUDIO_PATH } from './utils/appRoutes'
import { lazyWithChunkBoundary } from './ui/chunkBoundary'
import { useTranslation } from 'react-i18next'

const OxlycStudioApp = lazyWithChunkBoundary('i18n:router.mainInterface', () => import('./workbench/OxlycStudioApp'))

function RedirectToStudio(): JSX.Element {
  const location = useLocation()
  return <Navigate to={{ pathname: STUDIO_PATH, search: location.search }} replace />
}

function RouteLoading(): JSX.Element {
  const { t } = useTranslation()
  return (
    <div
      className="grid h-screen w-screen place-items-center bg-oxlyc-bg text-oxlyc-ink font-oxlyc-sans"
      aria-label={t('router.loading')}
    >
      {/* pending 规范 #1:统一品牌 spinner,杀自写 CSS 圆环 */}
      <OxlycLoadingMark size={28} label={t('router.loading')} />
    </div>
  )
}

export default function OxlycRouterApp(): JSX.Element {
  return (
    <HashRouter>
      <Routes>
        <Route
          path={`${STUDIO_PATH}/*`}
          element={(
            <React.Suspense fallback={<RouteLoading />}>
              <OxlycStudioApp />
            </React.Suspense>
          )}
        />
        <Route path="*" element={<RedirectToStudio />} />
      </Routes>
    </HashRouter>
  )
}

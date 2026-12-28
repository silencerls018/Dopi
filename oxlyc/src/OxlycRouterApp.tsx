import React from 'react'
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { OxlycLogoMark } from './design'
import { STUDIO_PATH } from './utils/appRoutes'
import { lazyWithChunkBoundary } from './ui/chunkBoundary'
import { useTranslation } from 'react-i18next'

// Both launch routes enter the studio. Start loading it during the initial
// render and redirect, retaining the normal chunk retry and recovery UI.
const loadStudio = () => import('./workbench/OxlycStudioApp')
let initialLoad: ReturnType<typeof loadStudio> | undefined = loadStudio()
void initialLoad.catch(() => { initialLoad = undefined })
const OxlycStudioApp = lazyWithChunkBoundary('i18n:router.mainInterface', () => initialLoad ?? loadStudio())

function RedirectToStudio(): React.JSX.Element {
  const location = useLocation()
  return <Navigate to={{ pathname: STUDIO_PATH, search: location.search }} replace />
}

function RouteLoading(): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div id="oxlyc-boot-shell" role="status" aria-busy="true">
      <OxlycLogoMark size={40} />
      <span>{t('router.loading')}</span>
    </div>
  )
}

export default function OxlycRouterApp(): React.JSX.Element {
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

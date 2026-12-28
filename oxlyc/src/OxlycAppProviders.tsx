import React from 'react'
import { MantineProvider } from '@mantine/core'
import { ModalsProvider } from '@mantine/modals'
import { Notifications } from '@mantine/notifications'
import { I18nextProvider } from 'react-i18next'
import { RootErrorBoundary } from './ui/ErrorBoundary'
import { FEEDBACK_LAYER_Z_INDEX } from './ui/feedbackLayer'
import { buildOxlycTheme } from './theme/oxlycTheme'
import { useOxlycColorScheme } from './theme/colorScheme'
import i18n from './i18n'

const oxlycTheme = buildOxlycTheme()

export function OxlycAppProviders({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { colorScheme } = useOxlycColorScheme()
  React.useEffect(() => window.oxlycDesktop?.app?.onServicesReady?.(() => {
    void import('./config/modelCatalogCache').then(({ notifyModelOptionsRefresh }) => {
      notifyModelOptionsRefresh('all')
      window.dispatchEvent(new CustomEvent('oxlyc-model-catalog-changed'))
    })
  }), [])

  return (
    <I18nextProvider i18n={i18n}>
      <MantineProvider theme={oxlycTheme} forceColorScheme={colorScheme} defaultColorScheme={colorScheme}>
        <ModalsProvider>
          <Notifications
            className="workbench-shell pointer-events-none [&[data-position=top-right]]:!top-[calc(var(--workbench-topbar-height)+12px)] [&[data-position=top-right]]:!right-3 [&[data-position=top-right]]:grid [&[data-position=top-right]]:gap-2 [body:has([data-oxlyc-right-panel=model])_&]:!right-[344px] [body:has([data-oxlyc-right-panel=tasks])_&]:!right-[404px]"
            classNames={{ notification: 'pointer-events-auto !mt-0' }}
            position="top-right"
            zIndex={FEEDBACK_LAYER_Z_INDEX}
            containerWidth={344}
            limit={2}
            autoClose={3000}
            transitionDuration={140}
            notificationMaxHeight={160}
          />
          <RootErrorBoundary>
            {children}
          </RootErrorBoundary>
        </ModalsProvider>
      </MantineProvider>
    </I18nextProvider>
  )
}

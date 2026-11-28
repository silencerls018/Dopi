import '../styles.css'
import '@/plugins/kanban/kanban.css'
import { QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router'
import { TITLEBAR_AREAS } from '@hermes/plugin-sdk'
import { RootErrorBoundary } from '@/components/error-boundary'
import { HapticsProvider } from '@/components/haptics-provider'
import { RootTooltipProvider } from '@/components/ui/tooltip'
import { ConfirmHost } from '@/components/confirm-host'
import { NotificationStack } from '@/components/notifications'
import { Slot } from '@/contrib/react/slot'
import { I18nProvider } from '@/i18n'
import { registerPluginLocales } from '@/i18n/plugin-i18n'
import { queryClient } from '@/lib/query-client'
import { bindApi } from '@/plugins/kanban/api'
import { KanbanBoardPage } from '@/plugins/kanban/board'
import { KANBAN_LOCALES } from '@/plugins/kanban/i18n'

export function mountKanbanEmbed(board: string): void {
  registerPluginLocales('kanban', KANBAN_LOCALES)
  // Reuse the upstream page and API. Board preference is local to this frame;
  // opening a project never changes Hermes's server-wide current board.
  const values = new Map<string, unknown>([['boardSlug', board]])
  const dispose = bindApi(
    (path, options) => window.hermesDesktop.api({ path: `/api/plugins/kanban${path}`, ...options }),
    {
      get: (key, fallback) => (values.has(key) ? (values.get(key) as typeof fallback) : fallback),
      set: (key, value) => {
        values.set(key, value)
      },
      remove: (key) => {
        values.delete(key)
      },
    },
    () => () => undefined,
  )
  // The embedded bridge has no native socket. Invalidate only while visible,
  // using the official query cache; this performs no model calls.
  const timer = window.setInterval(() => {
    if (!document.hidden) void queryClient.invalidateQueries({ queryKey: ['kanban'] })
  }, 5000)
  window.addEventListener(
    'pagehide',
    () => {
      clearInterval(timer)
      dispose()
    },
    { once: true },
  )
  createRoot(document.getElementById('root')!).render(
    <RootErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <I18nProvider configClient={null} initialLocale="zh">
          <HapticsProvider>
            <RootTooltipProvider>
              <HashRouter useTransitions={false}>
                <div className="flex h-dvh min-h-0 flex-col bg-background text-foreground">
                  <div className="flex min-h-10 items-center border-b px-4">
                    <Slot area={TITLEBAR_AREAS.center} />
                  </div>
                  <div className="min-h-0 flex-1">
                    <KanbanBoardPage />
                  </div>
                </div>
                <ConfirmHost />
                <NotificationStack />
              </HashRouter>
            </RootTooltipProvider>
          </HapticsProvider>
        </I18nProvider>
      </QueryClientProvider>
    </RootErrorBoundary>,
  )
  window.parent.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'ready' }, '*')
}

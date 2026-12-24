import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '@mantine/notifications/styles.css'
import '../../src/theme/oxlyc-tokens.css'
import { Notifications } from '@mantine/notifications'
import { buildOxlycTheme } from '../../src/theme/oxlycTheme'
import { useToastStore } from '../../src/ui/toast'
import i18n from '../../src/i18n'
import { ConfirmDialogHost } from '../../src/design/confirmDialog'
import { alertDialog, confirmDialog, promptDialog } from '../../src/design/confirmDialogStore'
import { confirmWindowClose } from '../../src/workbench/windowCloseDialog'
import { useProjectSaveStatus } from '../../src/workbench/project/projectSaveStatus'
import { useGenerationQueueStore } from '../../src/workbench/generationCanvas/runner/generationQueueStore'

await i18n.changeLanguage('zh-CN')
const results: Array<{ title: string; value: unknown }> = []
const record = (title: string, work: Promise<unknown>) => {
  void work.then(value => results.push({ title, value }))
}
const audit = {
  results,
  queue: () => {
    record('First', confirmDialog({ title: 'First', confirmLabel: 'Accept', cancelLabel: 'Cancel' }))
    record('Second', promptDialog({ title: 'Second', initialValue: 'original', confirmLabel: 'Save' }))
    record('Third', alertDialog({ title: 'Third', confirmLabel: 'Done' }))
  },
  cancel: () => record('Cancel me', confirmDialog({ title: 'Cancel me', confirmLabel: 'Accept', cancelLabel: 'Cancel' })),
  preview: (name = '晚风与潮汐', breakdown = false) => {
    useProjectSaveStatus.setState({ projectId: 'movie', phase: 'saved', lastSavedAt: Date.now() })
    record('Close preview', confirmWindowClose(name ? { id: 'movie', name } : null, breakdown))
  },
  language: (locale: string) => i18n.changeLanguage(locale).then(() => undefined),
  phase: (phase: 'saved' | 'error' | 'pending', projectId = 'movie') => useProjectSaveStatus.setState({ phase, projectId }),
  work: () => {
    const queue = useGenerationQueueStore.getState()
    const batch = queue.enqueueBatch([['a', 'b', 'c', 'd']], { projectId: 'movie', canvasId: 'scene' })
    queue.markRunning(batch, 'a')
    queue.markRunning(batch, 'b')
    queue.markSettled(batch, 'd', 'success')
    queue.enqueueBatch([['other']], { projectId: 'different', canvasId: 'scene' })
  },
  clearWork: () => useGenerationQueueStore.setState({ entries: [], batches: {} }),
  danger: () => record('Danger', confirmDialog({ title: '删除任务', message: '删除后将移除当前任务记录。\n已保存的项目内容会保留。', confirmLabel: '删除', cancelLabel: '取消', danger: true })),
  prompt: () => record('IME', promptDialog({ title: '任务名称', initialValue: '原始名称', confirmLabel: '保存' })),
  notice: () => useToastStore.getState().push({ id: 'feedback-preview', message: '生成完成：3 个成功，1 个失败。', type: 'warning', ttl: false, actionLabel: '查看任务', onAction: () => record('Notice action', Promise.resolve(true)) }),
}
Object.assign(window, { dialogQueueAudit: audit })
// Queue before the host mounts to exercise backlog replay as well as live dispatch.
audit.queue()
createRoot(document.getElementById('root')!).render(
  <React.StrictMode><MantineProvider theme={buildOxlycTheme()}><Notifications /><ConfirmDialogHost /></MantineProvider></React.StrictMode>,
)

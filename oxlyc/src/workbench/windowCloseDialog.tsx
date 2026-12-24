import React from 'react'
import { confirmDialog } from '../design/confirmDialogStore'
import i18n from '../i18n'
import { WindowCloseDetails, type CloseProject } from './WindowCloseDetails'

export function confirmWindowClose(project: CloseProject | null, breakdown: boolean) {
  const key = 'studio.closeWindow.'
  return confirmDialog({
    title: i18n.t('studio.closeTitle'),
    confirmLabel: i18n.t(key + (project ? 'save' : 'exit')),
    cancelLabel: i18n.t(key + (project ? 'stay' : 'stayLibrary')),
    panel: {
      className: 'window-close',
      dismissLabel: i18n.t(key + 'dismiss'),
      cancelHint: i18n.t(key + 'shortcut'),
      content: <WindowCloseDetails project={project} breakdown={breakdown} />,
    },
  })
}

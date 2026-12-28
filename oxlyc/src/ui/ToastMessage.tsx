import React from 'react'
import { notifications } from '@mantine/notifications'
import type { Toast } from './toast'

export function ToastMessage({
  id,
  message,
  actionLabel,
  onAction,
}: Pick<Toast, 'id' | 'message' | 'actionLabel' | 'onAction'>): React.JSX.Element {
  const handleAction = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    notifications.hide(id)
    onAction?.()
  }

  return (
    <span className="oxlyc-notice__message">
      <span className="oxlyc-notice__text">{message}</span>
      {actionLabel && onAction ? (
        <button
          type="button"
          onClick={handleAction}
          className="oxlyc-feedback__button oxlyc-notice__action"
        >
          {actionLabel}
        </button>
      ) : null}
    </span>
  )
}

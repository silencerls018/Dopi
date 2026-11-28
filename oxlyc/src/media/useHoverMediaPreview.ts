import React from 'react'
import { registerMediaSpacePreview } from './mediaSpaceGesture'

type Preview = (hovered: Element) => (() => void) | null

/** Keep the registration stable while a viewport render refreshes the callback. */
export function useHoverMediaPreview<T extends HTMLElement>(preview: Preview | null): React.RefCallback<T> {
  const action = React.useRef(preview)
  action.current = preview
  const detach = React.useRef<(() => void) | null>(null)
  const enabled = Boolean(preview)
  return React.useCallback((element: T | null) => {
    detach.current?.()
    detach.current = element && enabled
      ? registerMediaSpacePreview(element, hovered => action.current?.(hovered) ?? null)
      : null
  }, [enabled])
}

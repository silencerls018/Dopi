// 破坏性操作确认原语（审计 A7 根治）。
// 此前全仓 11 处 window.confirm/alert/prompt：视觉脱离设计系统、Playwright 驱动
// 自动 dismiss 导致删除链路永远测不到、Electron 下原生弹窗在 macOS 有焦点丢失史。
// promise 风格 API（confirmDialog/alertDialog/promptDialog）在 confirmDialogStore.ts，
// 谁写不可逆操作都走这里——原生三件套从此禁用（设计系统 §3.5）。
import React from 'react'
import { DesignModal } from './overlays'
import { WorkbenchButton } from './actions'
import { cn } from '../utils/cn'
import { bindConfirmDialogHost, type DialogRequest } from './confirmDialogStore'
import { useTranslation } from 'react-i18next'
import { DotMatrixIcon } from '../ui/app-shell/DotMatrixIcon'

/**
 * 全局宿主：App 根部挂一次。多请求按序排队逐个展示。
 * zIndex 高于设置窗口（9000）——确认可能从设置窗口内部发起。
 */
export function ConfirmDialogHost(): React.JSX.Element {
  const { t } = useTranslation()
  const [request, setActive] = React.useState<DialogRequest | null>(null)
  // Keep the panel in place while it fades out. Otherwise it snaps back to
  // a smaller, empty default confirmation for the last frames of the exit.
  const [leaving, setLeaving] = React.useState<DialogRequest | null>(null)
  const active = request ?? leaving
  const [inputValue, setInputValue] = React.useState('')
  const activeRef = React.useRef<DialogRequest | null>(null)
  const pendingRef = React.useRef<DialogRequest[]>([])
  const layer = React.useRef<HTMLDialogElement>(null)
  const actions = React.useRef<HTMLDivElement>(null)
  // A body portal is inert while the asset library or its image viewer is modal.
  const needsTopLayer = Boolean(request && document.querySelector('dialog:modal'))
  React.useLayoutEffect(() => {
    const dialog = layer.current
    if (!dialog) return
    dialog.showModal()
    return () => dialog.close()
  }, [needsTopLayer])

  React.useEffect(() => {
    const dispatch = (request: DialogRequest): void => {
      // React may replay state updaters. Queue mutations must happen once per
      // dispatched request, outside an updater and before the next render.
      if (activeRef.current) {
        pendingRef.current.push(request)
      } else {
        activeRef.current = request
        setLeaving(null)
        setActive(request)
      }
    }
    const backlog = bindConfirmDialogHost(dispatch)
    backlog.forEach(dispatch)
    return () => {
      bindConfirmDialogHost(null)
    }
  }, [])

  React.useEffect(() => {
    setInputValue(active?.kind === 'prompt' ? (active.initialValue ?? '') : '')
  }, [active])

  // Queued requests reuse the open modal. Never carry focus from another
  // request's affirmative action into the next confirmation.
  React.useLayoutEffect(() => {
    if (active?.kind === 'confirm') actions.current?.querySelector<HTMLButtonElement>('[data-confirm-dialog-cancel]')?.focus()
  }, [active])

  const settle = (value: boolean | string | null): void => {
    if (!active || activeRef.current !== active) return
    activeRef.current = pendingRef.current.shift() ?? null
    active.resolve(value)
    if (active.panel && !activeRef.current && !needsTopLayer) setLeaving(active)
    setActive(activeRef.current)
  }

  const cancelValue = active?.kind === 'prompt' ? null : false
  const tone = active?.danger ? 'danger' : (active?.tone ?? 'default')
  const icon = tone === 'danger' ? 'task-alert' : active?.kind === 'prompt' ? 'prompts' : 'info'

  const content = (
    <DesignModal
      opened={Boolean(request)}
      onExitTransitionEnd={() => setLeaving(null)}
      withinPortal={!needsTopLayer}
      closeOnEscape={!needsTopLayer}
      onClose={() => settle(cancelValue)}
      title={active?.title ?? ''}
      centered
      size="sm"
      zIndex={10000}
      classNames={{ content: active?.panel?.className }}
      closeButtonProps={{ 'aria-label': active?.panel?.dismissLabel ?? t('common.close') }}
      data-canvas-keyboard-lock="true"
      data-confirm-dialog={request?.kind}
    >
      <div className="oxlyc-confirm" data-tone={tone}>
        {active?.panel ? active.panel.content : <div className="oxlyc-confirm__message">
            <span className="oxlyc-confirm__symbol" aria-hidden="true">
              <DotMatrixIcon name={icon} size={26} />
            </span>
            {active?.message ? (
              <p className="oxlyc-confirm__description">
                {active.message}
              </p>
            ) : null}
        </div>}
        {active?.items?.length ? (
          <ul className="oxlyc-confirm__items" aria-label={active.title}>
            {active.items.map((item, index) => <li key={index}>{item}</li>)}
          </ul>
        ) : null}
        {active?.kind === 'prompt' ? (
          <input
            autoFocus
            value={inputValue}
            placeholder={active.placeholder}
            data-confirm-dialog-input="true"
            aria-label={active.title}
            className="oxlyc-confirm__input"
            onChange={(event) => setInputValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                settle(inputValue)
              }
            }}
          />
        ) : null}
        <div className="oxlyc-confirm__actions" ref={actions}>
          {active?.kind !== 'alert' ? (
            <WorkbenchButton
              className="oxlyc-feedback__button"
              data-autofocus={active?.kind === 'confirm' ? true : undefined}
              data-confirm-dialog-cancel="true"
              onClick={() => settle(cancelValue)}
            >
              {active?.cancelLabel ?? t('runtime.design.cancel')}
              {active?.panel?.cancelHint && <kbd aria-hidden="true">{active.panel.cancelHint}</kbd>}
            </WorkbenchButton>
          ) : null}
          <WorkbenchButton
            className={cn(
              'oxlyc-feedback__button oxlyc-feedback__button--primary',
              active?.danger && 'oxlyc-feedback__button--danger',
            )}
            data-confirm-dialog-confirm="true"
            onClick={() => settle(active?.kind === 'prompt' ? inputValue : true)}
          >
            {active?.confirmLabel ??
              (active?.kind === 'alert' ? t('runtime.design.gotIt') : t('runtime.design.confirm'))}
          </WorkbenchButton>
        </div>
      </div>
    </DesignModal>
  )
  if (!needsTopLayer) return content
  return (
    <dialog ref={layer} className="oxlyc-confirm-layer" role="presentation" onCancel={event => {
      event.preventDefault()
      settle(cancelValue)
    }}>
      {content}
    </dialog>
  )
}

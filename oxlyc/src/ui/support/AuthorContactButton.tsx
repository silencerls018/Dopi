import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronRight, IconPlayerPause, IconPlayerPlay, IconQrcode, IconX } from '@tabler/icons-react'
import { OxlycWordmark } from '../../design/identity'
import { useOxlycColorScheme } from '../../theme/colorScheme'
import { useFlowPaused } from '../../workbench/generationCanvas/components/useFlowPaused'
import { AuthorContactChannels } from './AuthorContactChannels'
import { AuthorInviteArt } from './AuthorInviteArt'
import type { AuthorContactScene } from './authorContactScene'
import './authorContact.css'

type Place = 'canvas' | 'general' | 'about'

function useCardArt(dark: boolean) {
  const host = useRef<HTMLDivElement>(null)
  const scene = useRef<AuthorContactScene | null>(null)
  const still = useFlowPaused()
  const [ready, setReady] = useState(false)
  const [paused, setPaused] = useState(false)
  const pauseRef = useRef(false)

  useEffect(() => {
    pauseRef.current = paused
    scene.current?.setPaused(paused)
  }, [paused])

  useEffect(() => {
    const element = host.current
    setReady(false)
    if (still || !element) return
    let cancelled = false
    const load = async () => {
      if (dark) {
        const { createStarlightScene } = await import('./authorStarlightScene')
        if (cancelled) return
        scene.current = createStarlightScene(element)
        setReady(true)
      } else {
        const { createAuthorContactScene } = await import('./authorContactScene')
        if (cancelled) return
        scene.current = createAuthorContactScene(element, {
          onStatus: (status) => {
            if (!cancelled) setReady(status === 'ready')
          },
        })
      }
      scene.current.setPaused(pauseRef.current)
    }
    // Contact codes and account actions work independently of the graphics backend.
    void load().catch(() => {
      if (!cancelled) setReady(false)
    })
    return () => {
      cancelled = true
      scene.current?.dispose()
      scene.current = null
    }
  }, [dark, still])

  return { host, scene, ready, paused, setPaused }
}

function ContactDialog({ dismiss }: { dismiss: () => void }) {
  const { t } = useTranslation()
  const { isDark } = useOxlycColorScheme()
  const dialog = useRef<HTMLDialogElement>(null)
  const outside = useRef(false)
  const titleId = useId()
  const { host, scene, ready, paused, setPaused } = useCardArt(isDark)
  const motionLabel = t(paused ? 'support.contact.play' : 'support.contact.pause')

  // Stay inside the originating popover's DOM for outside-click detection.
  // The native top layer handles clipping, stacking, focus and inert siblings.
  useLayoutEffect(() => {
    const element = dialog.current!
    const opener = document.activeElement
    element.showModal()
    element.focus({ preventScroll: true })
    return () => {
      element.close()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])

  return (
    <dialog
      ref={dialog}
      className="author-contact"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-canvas-keyboard-lock="true"
      data-canvas-wheel-lock="true"
      data-canvas-pointer-lock="true"
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault()
        dismiss()
      }}
      onPointerDown={(event) => {
        outside.current = event.target === event.currentTarget
        event.stopPropagation()
      }}
      onClick={(event) => {
        event.stopPropagation()
        if (outside.current && event.target === event.currentTarget) dismiss()
      }}
    >
      <div
        className="author-card"
        data-theme-art={isDark ? 'iris' : 'green'}
        onPointerMove={(event) => {
          if (!ready || paused || event.pointerType === 'touch') return
          const box = event.currentTarget.getBoundingClientRect()
          scene.current?.setPointer(
            (2 * (event.clientX - box.left)) / box.width - 1,
            (2 * (event.clientY - box.top)) / box.height - 1,
          )
        }}
        onPointerLeave={() => scene.current?.setPointer(0, 0)}
      >
        <div ref={host} className="author-card__art" aria-hidden="true" />
        <header className="author-card__header">
          <div className="author-card__title">
            <h2 id={titleId}>{t('support.contact.title')}</h2>
            <OxlycWordmark fontSize={15} />
          </div>
          <div className="author-card__controls">
            {ready && (
              <button
                type="button"
                title={motionLabel}
                aria-label={motionLabel}
                aria-pressed={paused}
                onClick={() => setPaused(!paused)}
              >
                {paused ? <IconPlayerPlay size={16} /> : <IconPlayerPause size={16} />}
              </button>
            )}
            <button
              type="button"
              aria-label={t('support.contact.close')}
              title={t('support.contact.close')}
              onClick={dismiss}
            >
              <IconX size={18} />
            </button>
          </div>
        </header>
        <AuthorContactChannels />
      </div>
    </dialog>
  )
}

export function AuthorContactButton({ place }: { place: Place }): React.JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const about = place === 'about'
  return (
    <>
      <button
        type="button"
        className="author-invite"
        data-author-invite={place}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        {about ? <IconQrcode size={17} aria-hidden="true" /> : <AuthorInviteArt />}
        <span className="author-invite__label">{t('support.contact.invite.' + place)}</span>
        {!about && (
          <span className="author-invite__action">
            {t('support.contact.contactShort')}
            <IconChevronRight size={14} stroke={1.8} aria-hidden="true" />
          </span>
        )}
      </button>
      {open && <ContactDialog dismiss={() => setOpen(false)} />}
    </>
  )
}

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconChevronRight,
  IconBrandTiktokFilled,
  IconCheck,
  IconCopy,
  IconPlayerPause,
  IconPlayerPlay,
  IconQrcode,
  IconX,
} from '@tabler/icons-react'
import { OxlycWordmark } from '../../design/identity'
import { useOxlycColorScheme } from '../../theme/colorScheme'
import { copyTextToClipboard } from '../../utils/copyTextToClipboard'
import { useFlowPaused } from '../../workbench/generationCanvas/components/useFlowPaused'
import { AUTHOR_DOUYIN, AUTHOR_WECHAT } from './supportContact'
import { AuthorInviteArt } from './AuthorInviteArt'
import type { AuthorContactScene } from './authorContactScene'
import wechatQr from './assets/author-wechat.png'
import douyinQr from './assets/author-douyin.png'
import './authorContact.css'

type Place = 'canvas' | 'general' | 'about'
const channels = {
  wechat: { id: AUTHOR_WECHAT, qr: wechatQr },
  douyin: { id: AUTHOR_DOUYIN, qr: douyinQr },
}

function ChatMark() {
  return (
    <svg width="23" height="23" viewBox="0 0 28 26" aria-hidden="true">
      <path
        fill="#0cb764"
        d="M19.92 9.7c-6.5-.1-10.65 4.44-9.42 9.18a12 12 0 0 1-4.04-.78l-3.8 1.84.99-3.58A7.7 7.7 0 0 1 .6 10.27c0-4.64 4.38-8.32 9.75-8.32 5.16 0 9.28 3.42 9.57 7.75Z"
      />
      <path
        fill="#0cb764"
        d="M12 17c0-3.58 3.55-6.54 7.85-6.54 4.25 0 7.65 2.96 7.65 6.54a6.2 6.2 0 0 1-2.73 5.01l.78 2.87-3.04-1.68a9.6 9.6 0 0 1-2.66.41c-4.3 0-7.85-2.99-7.85-6.61Z"
      />
      <g fill="#fff">
        <circle cx="7" cy="8" r="1.27" />
        <circle cx="13.55" cy="8" r="1.27" />
        <circle cx="17.2" cy="15.3" r="1" />
        <circle cx="22.25" cy="15.3" r="1" />
      </g>
    </svg>
  )
}

function Channel({ name }: { name: keyof typeof channels }) {
  const { t } = useTranslation()
  const { id, qr } = channels[name]
  const input = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState<'idle' | 'copied' | 'manual'>('idle')
  const timer = useRef<number>()
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const copy = async () => {
    const copied = await copyTextToClipboard(id).catch(() => false)
    if (!input.current) return
    window.clearTimeout(timer.current)
    if (!copied) {
      input.current.focus({ preventScroll: true })
      input.current.select()
      setStatus('manual')
      return
    }
    setStatus('copied')
    timer.current = window.setTimeout(() => setStatus('idle'), 2300)
  }

  const prefix = 'support.contact.' + name
  return (
    <section className="author-card__paper" data-contact-channel={name}>
      <div className="author-card__channel">
        {name === 'wechat' ? <ChatMark /> : <IconBrandTiktokFilled size={21} aria-hidden="true" />}
        <h3>{t(prefix + '.name')}</h3>
        <span>{t(prefix + '.scan')}</span>
      </div>
      <img className="author-card__qr" src={qr} alt={t(prefix + '.qr')} draggable={false} />
      <div className="author-card__account">
        <input
          ref={input}
          type="text"
          readOnly
          value={id}
          aria-label={t(prefix + '.id')}
          onFocus={(event) => event.currentTarget.select()}
        />
        <button type="button" onClick={copy} aria-label={t(prefix + '.copy')}>
          {status === 'copied' ? <IconCheck size={15} /> : <IconCopy size={14} />}
          <span role="status">
            {status === 'copied'
              ? t('support.copied')
              : status === 'manual'
                ? t('support.contact.manual')
                : t('support.contact.copy')}
          </span>
        </button>
      </div>
    </section>
  )
}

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
    // The two local codes and account actions work independently of the graphics backend.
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
        <div className="author-card__codes">
          <Channel name="wechat" />
          <Channel name="douyin" />
        </div>
      </div>
    </dialog>
  )
}

export function AuthorContactButton({ place }: { place: Place }): JSX.Element {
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

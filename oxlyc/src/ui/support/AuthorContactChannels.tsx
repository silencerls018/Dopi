import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IconBrandTiktokFilled, IconCheck, IconCopy, IconQrcode } from '@tabler/icons-react'
import { copyTextToClipboard } from '../../utils/copyTextToClipboard'
import {
  AUTHOR_DOUYIN,
  AUTHOR_WECHAT,
  CO_CREATOR_DOUYIN,
  CO_CREATOR_DOUYIN_NAME,
  CO_CREATOR_WECHAT_NAME,
} from './supportContact'
import wechatQr from './assets/author-wechat.png'
import douyinQr from './assets/author-douyin.png'
import coCreatorWechat from './assets/co-creator-wechat.png'
import coCreatorDouyin from './assets/co-creator-douyin.png'

type Account = { qr: string; id?: string; nickname?: string }
type Contacts = Record<'wechat' | 'douyin', Account>

const author: Contacts = {
  wechat: { id: AUTHOR_WECHAT, qr: wechatQr },
  douyin: { id: AUTHOR_DOUYIN, qr: douyinQr },
}

const coCreators: Contacts = {
  // The WeChat invitation only supplies a display name, not a searchable WeChat ID.
  wechat: { nickname: CO_CREATOR_WECHAT_NAME, qr: coCreatorWechat },
  douyin: { nickname: CO_CREATOR_DOUYIN_NAME, id: CO_CREATOR_DOUYIN, qr: coCreatorDouyin },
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

function Channel({ name, account }: { name: keyof Contacts; account: Account }) {
  const { t } = useTranslation()
  const { id, qr, nickname } = account
  const prefix = 'support.contact.' + name
  const channel = t(prefix + '.name')
  const labels = { nickname, channel: t(prefix + '.id') }
  return (
    <div className="author-card__channel" data-contact-channel={name}>
      <div className="author-card__platform">
        {name === 'wechat' ? <ChatMark /> : <IconBrandTiktokFilled size={21} aria-hidden="true" />}
        <h4>{channel}</h4>
        <span>{nickname || t(prefix + '.scan')}</span>
      </div>
      <img
        className="author-card__qr"
        src={qr}
        alt={nickname ? t('support.contact.namedQr', { nickname, channel }) : t(prefix + '.qr')}
        draggable={false}
      />
      {id ? (
        <AccountCopy
          id={id}
          label={nickname ? t('support.contact.namedId', labels) : labels.channel}
          action={nickname ? t('support.contact.copyNamed', labels) : t(prefix + '.copy')}
        />
      ) : (
        <div className="author-card__scan">
          <IconQrcode size={15} aria-hidden="true" />
          {t(prefix + '.scan')}
        </div>
      )}
    </div>
  )
}

function AccountCopy({ id, label, action }: { id: string; label: string; action: string }) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState<'idle' | 'copied' | 'manual'>('idle')
  const timer = useRef<number>(undefined)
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

  return (
    <div className="author-card__account">
      <input
        ref={input}
        type="text"
        readOnly
        value={id}
        aria-label={label}
        onFocus={(event) => event.currentTarget.select()}
      />
      <button type="button" onClick={copy} aria-label={action}>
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
  )
}

function CreatorGroup({ group, contacts }: { group: 'author' | 'coCreators'; contacts: Contacts }) {
  const { t } = useTranslation()
  const heading = useId()
  return (
    <section className="author-card__paper" data-contact-group={group} aria-labelledby={heading}>
      <h3 id={heading} className="author-card__group-name">
        {t('support.contact.' + group)}
      </h3>
      <div className="author-card__codes">
        <Channel name="wechat" account={contacts.wechat} />
        <Channel name="douyin" account={contacts.douyin} />
      </div>
    </section>
  )
}

export function AuthorContactChannels() {
  return (
    <div className="author-card__groups">
      <CreatorGroup group="author" contacts={author} />
      <CreatorGroup group="coCreators" contacts={coCreators} />
    </div>
  )
}

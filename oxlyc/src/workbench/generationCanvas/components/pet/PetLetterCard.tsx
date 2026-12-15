import React from 'react'
import { IconBooks, IconChevronDown, IconChevronLeft, IconChevronRight, IconFlower, IconPencil, IconPlant2, IconX } from '@tabler/icons-react'
import { letters } from './petLetters'
import { activityNames, bondLevel, friendship, localDay } from './petGrowth'
import { keepsakeId, memoryOf, ornament, readyStory } from './petKeepsakes'
import { petArtTitle } from './petArtBrief'
import type { PetLetter, PostAction } from './petPost'
import { PetKeepsakeArt } from './PetKeepsakeArt'
import { PetArtInvitation } from './PetArtInvitation'
import type { PetArtwork } from './usePetArtwork'
import './petLetter.css'

function Heart({ filled }: { filled: boolean }) {
  return <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
    <path d="M12 21C8 18 2 13 2 8Q2 3 7 3Q10 3 12 6Q15 3 18 3Q23 4 22 10Q21 15 12 21Z" />
  </svg>
}

export function Postmark() {
  return <svg aria-hidden="true" width="34" height="33" viewBox="0 0 36 36" fill="none" strokeLinejoin="round">
    <g transform="rotate(9 18 21)" stroke="#81587a" strokeWidth="1.2">
      <rect x="3" y="10" width="29" height="21" rx="4.5" fill="#ffe7eb" />
      <path d="M5 29L17.5 19L30 29" fill="#fff7eb" stroke="#e1a8af" />
      <path d="M4 12Q4 10 8 10H28Q31 10 31 12L18 23Z" fill="#fffbef" stroke="#d28e97" />
      <path d="M18 26C5 18 16 14 18 19C21 14 30 19 18 26Z" fill="#f5819a" stroke="#c85076" />
    </g>
    <path d="M28 1Q29 8 35 8Q29 9 28 15Q26 9 21 8Q27 7 28 1Z" fill="#ffdc72" stroke="#fff9ea" strokeWidth="1.3" />
  </svg>
}

export function GardenLights() {
  return <svg aria-hidden="true" className="pet-garden-lights" viewBox="0 0 158 90" fill="none">
    <g transform="translate(60 -5) scale(-1 1)" stroke="#905163" strokeWidth="1.5" strokeLinecap="round">
      <path d="M34 65V25C34 12 49 16 46 23L44 25" />
      <path d="M40 27H49Q55 37 49 46H40Q34 37 40 27" fill="#ffcf74" />
      <path d="M40 28H49M40 46H49M44 47V51" strokeWidth="3" />
      <path d="M44 30Q46 36 50 36Q45 37 44 42Q43 37 39 36Q43 35 44 30" fill="white" stroke="#fff6cb" />
    </g>
    {[[13, 37], [61, 56], [100, 29], [117, 63], [146, 44]].map(([x, y], i) =>
      <circle key={x} cx={x} cy={y} r={i % 2 ? 1.6 : 2.2} fill="#fffeb6" style={{ animationDelay: -i * 1.37 + 's' }} />)}
  </svg>
}

function Diary({ letter: { bond, chat }, en }: { letter: PetLetter; en: boolean }) {
  const lang = en ? 1 : 0
  const level = bondLevel(bond.days)
  const { title, surprise } = friendship[level]
  const next = friendship[level + 1]?.days
  const delivered = bond.lastGift === localDay()
  const last = bond.moments.at(-1)
  return <details className="pet-diary" data-pet-diary={level}>
    <summary data-pet-moments={bond.moments.length}>
      <IconFlower size={15} />
      <span>{last ? activityNames[last][lang] : en ? 'Our memories' : '我们的小事'}</span>
      {en ? `Day ${bond.days} together` : `相伴 ${bond.days} 天`}
      <IconChevronDown size={14} />
    </summary>
    <div className="pet-diary__entry">
    <div className="pet-diary__title">
      <strong><IconFlower size={15} />{title[lang]}</strong>
      {bond.sign && (bond.sign === 'wink' ? (en ? 'Our wink' : '暗号 · 眨眼睛') : (en ? 'Our forehead bump' : '暗号 · 碰额头'))}
    </div>
    {bond.moments.length > 0 && <div className="pet-diary__petals">
      {bond.moments.map(moment => <span key={moment}>
        <Heart filled />
        {activityNames[moment][lang]}
      </span>)}
    </div>}
    {chat && <div className="pet-diary__hint">
      {delivered && !chat.complete && (en ? 'Today’s picture is yours. ' : '今天的画送到啦。')}{chat.hints[lang]}
    </div>}
    {surprise && <div className="pet-diary__next">{en ? `Day ${next} · ${surprise[1]}` : `第 ${next} 天 · ${surprise[0]}`}</div>}
    </div>
  </details>
}

type Props = { letter: PetLetter; art: PetArtwork; en: boolean; onAct: (value: PostAction) => void; close: () => void }
export function PetLetterCard({ letter, art, en, onAct, close }: Props) {
  const { topic, pages, prompt, index, drawing, thanked } = letter
  const lang = en ? 1 : 0
  const page = index === undefined ? undefined : pages[index]
  const placed = page && ornament(pages, letter.journal) === page
  const memory = page && memoryOf(page, letter.journal)
  const revisit = readyStory(page, letter.journal, localDay()) && (letter.bond.days < 2 || letter.bond.sign)
  const tale = letters[page?.kind ?? topic]
  const answer = page && tale.answers[page.variant]
  const chat = !page && letter.chat
  const title = page ? (en ? 'Our sketchbook' : '我们的画册') : chat ? (en ? 'Garden diary' : '花圃日记') : (en ? 'Garden mail' : '花圃来信')
  const stamp = en ? 'Add a heart' : '贴颗心'
  const writing = !!art.writing
  const main = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    // The question and the picture replace each other. Keep keyboard focus
    // inside the paper without taking it away from the page arrows.
    const panel = main.current
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true })
  }, [topic, drawing, index, writing, letter.answered])
  return <div ref={main} data-pet-letter={chat ? 'diary' : topic} data-canvas-keyboard-lock="" role="dialog" aria-label={title} tabIndex={-1}
    onKeyDown={e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        onAct(e.key === 'ArrowLeft' ? 'older' : 'newer')
      }
      e.stopPropagation()
    }}>
    <div className="pet-paper__head">
      <strong>{page ? <IconBooks size={16} /> : <Postmark />}{title}</strong>
      {page && !drawing && <button type="button" data-pet-display="" aria-pressed={placed}
        title={placed ? en ? 'Put this ornament away' : '收起花圃里的摆件' : en ? 'Keep this ornament in the garden' : '把这幅画里的小物件摆在花圃'}
        onClick={() => onAct('display')}>
        <IconPlant2 size={15} />{placed ? en ? 'On display' : '已摆好' : en ? 'Display' : '摆到花圃'}
      </button>}
      {!page && pages.length > 0 && <button type="button" data-pet-album="" onClick={() => onAct('album')}>
        <IconBooks size={15} />{en ? 'Sketchbook' : '翻画册'}
      </button>}
      <button type="button" className="pet-paper__close" aria-label={en ? 'Close' : '收起来'} onClick={close}>
        <IconX size={15} />
      </button>
    </div>
    <div aria-live="polite" aria-atomic="true">
      {page && answer ? <>
        <div className="pet-paper__photo" key={page.kind + page.variant}>
          {drawing ? <div className="pet-paper__progress"><IconPencil size={19} />{en ? 'One more little line…' : '等一下，还有最后一笔……'}</div>
            : <div data-pet-drawing={page.kind} data-variant={page.variant} role="img" aria-label={answer.choice[lang]}>
              <PetKeepsakeArt {...page} />
              {page.heart && <span className="pet-paper__sticker"><Heart filled /></span>}
            </div>}
        </div>
        <p>{drawing ? answer.choice[lang] : (thanked ? tale.thanks : answer.reply)[lang]}</p>
        {memory && !drawing && <div className="pet-paper__kept" data-pet-kept={keepsakeId(page)}>
          <strong>{memory.choice[lang]}</strong> · {memory.line[lang]}
        </div>}
      </> : <>
        {chat && chat.about && <div className="pet-paper__recall" data-pet-recall={keepsakeId(chat.about)}>
          <span><PetKeepsakeArt {...chat.about} /></span>
          <strong>{petArtTitle(chat.about, en)}</strong>
        </div>}
        <p>{prompt[lang]}</p>
      </>}
    </div>
    {page && index !== undefined ? !drawing && <div className="pet-paper__bottom">
      <button type="button" data-pet-stamp="" aria-pressed={page.heart} aria-label={stamp}
        title={page.heart ? en ? 'Remove heart' : '取下爱心' : stamp} onClick={() => onAct('stamp')}>
        <Heart filled={page.heart} />{page.heart ? (en ? 'Loved' : '贴好啦') : stamp}
      </button>
      {pages.length > 1 && <span className="pet-paper__pages" title={en ? `${pages.length} collected` : `已收下 ${pages.length} 幅`}>
        <button type="button" aria-disabled={index + 1 === pages.length} aria-label={en ? 'Previous' : '上一张'} onClick={() => onAct('older')}><IconChevronLeft size={15} /></button>
        {en ? `Page ${pages.length - index}` : `第 ${pages.length - index} 页`}
        <button type="button" aria-disabled={!index} aria-label={en ? 'Next' : '下一张'} onClick={() => onAct('newer')}><IconChevronRight size={15} /></button>
      </span>}
      <button type="button" data-pet-more="" onClick={() => onAct(revisit ? 'recall' : 'question')}>
        {revisit ? en ? 'Our story' : '听后续' : en ? 'Chat' : '聊两句'}<IconChevronRight size={13} />
      </button>
    </div> : chat ? <>
      <div className="pet-paper__answers">
        {letter.answered ? <button type="button" data-pet-talk="close" onClick={close}>{en ? 'Stay with me' : '陪我待一会儿吧'}<Heart filled /></button>
          : chat.choices.map((choice, i) => <button type="button" key={i} data-pet-talk={i} onClick={() => onAct(i === 0 ? 0 : 1)}>
            {choice[lang]}<IconChevronRight size={14} />
          </button>)}
      </div>
      <Diary letter={letter} en={en} />
    </> : <div className="pet-paper__answers">
      {tale.answers.map(({ choice }, i) => <button key={i} type="button" data-pet-answer={i} onClick={() => onAct(i === 0 ? 0 : 1)}>
        {choice[lang]}{pages.some(p => p.kind === topic && p.variant === i)
          ? <span>{en ? 'Revisit' : '看旧画'}</span> : <IconChevronRight size={14} />}
      </button>)}
      {!!pages.length && <Diary letter={letter} en={en} />}
    </div>}
    {page && !drawing && <PetArtInvitation art={art} page={page} en={en} />}
    {letter.temporary && <small>{en ? 'Storage unavailable. Kept for this session only.' : '设备暂时无法保存，画册仅在本次打开时保留。'}</small>}
  </div>
}

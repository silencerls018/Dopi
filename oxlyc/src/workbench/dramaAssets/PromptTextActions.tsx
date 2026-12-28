import { assetText } from './assetText'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { IconMaximize, IconMinimize } from '@tabler/icons-react'
import { copyTextToClipboard } from '../../utils/copyTextToClipboard'
import './promptTextActions.css'

type TextProps = {
  label: string
  text: string
  field?: RefObject<HTMLTextAreaElement | null>
  onChange?: (text: string) => void
}

export function CopyPrompt({ label, text, field }: TextProps) {
  const [result, setResult] = useState<{ value: string; copied: boolean }>()
  useEffect(() => {
    if (!result) return
    const timer = setTimeout(() => setResult(undefined), result.copied ? 1800 : 5000)
    return () => clearTimeout(timer)
  }, [result])
  const current = result?.value === text ? result : undefined
  return <>
    <button type="button" aria-label={assetText('复制{0}', label)} className="prompt-copy" disabled={!text.trim()}
      onClick={async event => {
        const copied = await copyTextToClipboard(text, event.currentTarget.ownerDocument).catch(() => false)
        if (!copied && field?.current?.value === text) {
          field.current.focus({ preventScroll: true })
          field.current.select()
        }
        setResult({ value: text, copied })
      }}>
      <span role="status">{current?.copied ? assetText('已复制') : assetText('复制')}</span>
    </button>
    {current && !current.copied && <small role="alert">{assetText('无法写入剪贴板，请使用系统复制快捷键。')}</small>}
  </>
}

function ExpandedPrompt({ label, text, field, onChange, close }: TextProps & { close: () => void }) {
  const modal = useRef<HTMLDialogElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const dialog = modal.current!
    const input = editor.current!
    const original = field?.current
    dialog.showModal()
    input.focus({ preventScroll: true })
    if (original) {
      input.setSelectionRange(original.selectionStart, original.selectionEnd, original.selectionDirection)
      input.scrollTop = original.scrollTop * input.scrollHeight / Math.max(1, original.scrollHeight)
    }
    return () => {
      dialog.close()
      if (original?.isConnected) {
        original.setSelectionRange(input.selectionStart, input.selectionEnd, input.selectionDirection)
        original.scrollTop = input.scrollTop * original.scrollHeight / Math.max(1, input.scrollHeight)
      }
    }
  }, [field])
  return <dialog ref={modal} className="drama-expanded-prompt" aria-label={assetText('放大查看{0}', label)}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close() }}>
    <div className="drama-writing-field-heading">
      <strong>{label}</strong><small>{text.length.toLocaleString()} {assetText('字符')}</small>
      <CopyPrompt text={text} label={label} field={editor} />
      <button type="button" onClick={close}><IconMinimize size={15} aria-hidden />{assetText('收起')}</button>
    </div>
    <textarea ref={editor} aria-label={label} readOnly={!onChange} value={text}
      onChange={onChange && (event => onChange(event.target.value))} />
  </dialog>
}

export function PromptTextActions(props: TextProps) {
  const [expanded, setExpanded] = useState(false)
  return <>
    <CopyPrompt {...props} />
    <button type="button" aria-label={assetText('放大{0}', props.label)} aria-haspopup="dialog"
      onClick={() => setExpanded(true)}><IconMaximize size={14} aria-hidden />{assetText('放大')}</button>
    {expanded && <ExpandedPrompt {...props} close={() => setExpanded(false)} />}
  </>
}

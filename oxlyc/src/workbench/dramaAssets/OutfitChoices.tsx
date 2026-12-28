import { assetText } from './assetText'
import { useEffect, useRef, useState } from 'react'
import { IconSparkles, IconPlayerStop } from '@tabler/icons-react'
import { wardrobePromptIssue } from '../../../electron/shared/drama/wardrobeContext'
import { withoutOutfitSlot } from '../../../electron/shared/drama/outfitSlot'
import { dramaExecutionLabel } from './dramaExecutionSelection'
import { fillOutfitSlot } from './outfitChoiceText'
import { breakdownOutfitSuggestions, requestOutfitRecommendations, type OutfitAdvisor } from './outfitRecommendations'
import type { DramaAsset } from './model'
import type { LibraryDocument } from './librarySession'
import './outfitChoices.css'

type Props = {
  id: string
  asset: DramaAsset
  doc: LibraryDocument
  advisor?: OutfitAdvisor
  note: string
  issue?: string
  disabled: boolean
  onChoose: (text: string) => void
}

export function OutfitChoices({ id, asset, doc, advisor, note, issue, disabled, onChoose }: Props) {
  const [selected, setSelected] = useState<{ template: string; choice: string }>()
  const [generated, setGenerated] = useState<{ template: string; choices: string[] }>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const pending = useRef<AbortController | null>(null)
  const applied = selected && fillOutfitSlot(selected.template, selected.choice) === note ? selected : undefined
  const template = applied?.template ?? note
  useEffect(() => {
    setBusy(false)
    setFailure('')
    return () => {
      pending.current?.abort()
      pending.current = null
    }
  }, [template, disabled])
  if (!applied && (!issue || wardrobePromptIssue(asset, withoutOutfitSlot(note), doc.library.assets))) {
    return issue ? <small className="wardrobe-question" role="status" id={id}>{issue}</small> : null
  }

  const choices = generated?.template === template ? generated.choices : breakdownOutfitSuggestions(asset, doc)
  const recommend = async () => {
    if (pending.current) {
      pending.current.abort()
      pending.current = null
      setBusy(false)
      return
    }
    if (!advisor || disabled) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setFailure('')
    try {
      const items = await requestOutfitRecommendations(advisor, asset, doc.library.assets, template, controller.signal, doc)
      if (!controller.signal.aborted) setGenerated({ template, choices: items })
    } catch (error) {
      if (!controller.signal.aborted) setFailure(error instanceof Error ? error.message : assetText('推荐暂不可用，可直接填写服装。'))
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setBusy(false)
      }
    }
  }
  const buttonLabel = busy ? assetText('停止推荐') : choices.length ? assetText('换一组') : assetText('AI 推荐搭配')
  const hint = applied ? assetText('已填入，可继续编辑。') : choices.length ? assetText('可点选搭配或添加服装参考图。')
    : note ? assetText('可直接改写，或添加服装参考图。') : assetText('可直接输入，或添加服装参考图。')
  return <div className="outfit-choices">
    <div className="outfit-choices-heading">
      <small role="status" id={id}>{!!choices.length && <strong>{assetText('AI 推测')}</strong>}{hint}</small>
      {advisor && <button type="button" disabled={disabled} aria-label={buttonLabel}
        title={busy ? assetText('停止本次推荐') : assetText('使用 ') + dramaExecutionLabel(advisor.execution) + assetText(' 推荐搭配，点击选项才会填入')}
        onClick={() => void recommend()}>
        {busy ? <IconPlayerStop size={15} aria-hidden /> : <IconSparkles size={15} aria-hidden />}{buttonLabel}
      </button>}
    </div>
    {!!choices.length && <div className="outfit-options" role="group" aria-label={assetText('AI 推荐的搭配')} aria-busy={busy}>
      {choices.map(choice => <button type="button" key={choice} data-outfit-choice disabled={disabled}
        aria-pressed={applied?.choice === choice} onClick={() => {
          pending.current?.abort()
          setSelected({ template, choice })
          onChoose(fillOutfitSlot(template, choice))
        }}>{choice}</button>)}
    </div>}
    {busy && <small role="status">{assetText('正在推荐搭配…')}</small>}
    {failure && <small role="alert">{failure}</small>}
  </div>
}

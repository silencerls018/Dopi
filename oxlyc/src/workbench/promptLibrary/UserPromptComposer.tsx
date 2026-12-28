import React from 'react'
import { PromptCoverVideo } from './PromptCoverVideo'
import { useTranslation } from 'react-i18next'
import { IconPhoto, IconPhotoPlus, IconUpload } from '@tabler/icons-react'
import { DotMatrixIcon } from '../../ui/app-shell/DotMatrixIcon'
import { cn } from '../../utils/cn'
import type { LibraryPrompt, PromptMediaType } from '../api/promptLibraryApi'
import type { UserPromptDraft } from './useUserPrompts'
import { PromptCoverAssetDialog } from './PromptCoverAssetDialog'
import { getDesktopBridge } from '../../desktop/bridge'

type Props = {
  /** 传入则为编辑态(预填),否则新建态。 */
  initial?: LibraryPrompt | null
  projectId: string | null
  onSubmit: (draft: UserPromptDraft) => Promise<void>
  onCancel: () => void
}

const TYPE_OPTIONS: PromptMediaType[] = ['image', 'video']

// 我的库新建/编辑表单(内联在画廊顶部)。标题选填、提示词必填、图/视频自选。
export function UserPromptComposer({ initial, onSubmit, onCancel }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const [title, setTitle] = React.useState(initial?.title ?? '')
  const [prompt, setPrompt] = React.useState(initial?.prompt ?? '')
  const [promptType, setPromptType] = React.useState<PromptMediaType>(initial?.promptType ?? 'image')
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [cover, setCover] = React.useState<{ url: string; title?: string; type: PromptMediaType } | null>(initial?.mediaUrl ? { url: initial.mediaUrl, title: initial.title, type: initial.mediaType } : null)
  const [coverBrowserOpen, setCoverBrowserOpen] = React.useState(false)
  const [uploadingCover, setUploadingCover] = React.useState(false)
  const promptRef = React.useRef<HTMLTextAreaElement>(null)

  React.useEffect(() => {
    promptRef.current?.focus()
  }, [])

  const submit = async () => {
    const trimmed = prompt.trim()
    if (!trimmed) {
      setError(t('libraries.prompt.composer.required'))
      promptRef.current?.focus()
      return
    }
    setSaving(true)
    setError(null)
    try {
      await onSubmit({
        title: title.trim() || undefined,
        prompt: trimmed,
        promptType,
        cover: cover ? { url: cover.url, type: cover.type } : null,
        referenceImages: initial?.referenceImages ?? [],
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : t('libraries.prompt.composer.saveFailed'))
      setSaving(false)
    }
  }

  const inputCls = cn(
    'w-full bg-oxlyc-paper border border-oxlyc-line rounded-oxlyc px-3 py-2 text-body-sm text-oxlyc-ink',
    'placeholder:text-oxlyc-ink-40 focus:outline-none focus:border-oxlyc-accent',
  )

  const uploadCover = async (file: File) => {
    const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif)$/i.test(file.name)
    const isVideo = file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(file.name)
    if (!isImage && !(promptType === 'video' && isVideo)) {
      setError(promptType === 'video' ? '请选择图片或视频文件' : t('libraries.prompt.cover.imageOnly'))
      return
    }
    setUploadingCover(true)
    setError(null)
    try {
      const bridge = getDesktopBridge()?.promptLibrary
      if (!bridge?.uploadCover) throw new Error('请重启软件以启用独立封面存储')
      const cover = await bridge.uploadCover({ fileName: file.name, bytes: await file.arrayBuffer(), promptType })
      setCover({ ...cover, title: file.name })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('libraries.prompt.cover.uploadFailed'))
    } finally {
      setUploadingCover(false)
    }
  }

  return (
    <div className={cn('prompt-library-composer select-text mb-3 p-3.5 rounded-oxlyc-lg border border-oxlyc-line bg-oxlyc-ink-02')}>
      <div className={cn('flex items-center gap-2 mb-2.5')}>
        <b className={cn('text-caption font-semibold text-oxlyc-ink')}>
          {initial ? t('libraries.prompt.composer.edit') : t('libraries.prompt.composer.create')}
        </b>
        <span className={cn('flex-1')} />
        <div
          className={cn('prompt-library-tabs inline-flex p-0.5')}
          role="tablist"
          aria-label={t('libraries.prompt.composer.typeAria')}
        >
          {TYPE_OPTIONS.map((option) => {
            const active = promptType === option
            return (
              <button
                key={option}
                type="button"
                role="tab"
                aria-selected={active}
                className={cn(
                  'px-3 py-0.5 text-caption cursor-pointer border-0 bg-transparent',
                  active
                    ? 'bg-oxlyc-paper text-oxlyc-ink font-semibold shadow-oxlyc-sm'
                    : 'text-oxlyc-ink-60 hover:text-oxlyc-ink',
                )}
                disabled={uploadingCover || saving}
                onClick={() => { setPromptType(option); if (option === 'image' && cover?.type === 'video') setCover(null) }}
              >
                {t(`libraries.prompt.category.${option}` as 'libraries.prompt.category.image')}
              </button>
            )
          })}
        </div>
      </div>

      <input
        className={cn(inputCls, 'mb-2')}
        placeholder={t('libraries.prompt.composer.titlePlaceholder')}
        value={title}
        maxLength={60}
        onChange={(e) => setTitle(e.target.value)}
      />
      <textarea
        ref={promptRef}
        className={cn(inputCls, 'resize-none h-24 leading-relaxed')}
        placeholder={t('libraries.prompt.composer.promptPlaceholder')}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') void submit()
        }}
      />

      <div className="prompt-library-cover mt-2.5 rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper p-2.5">
        <div className="mb-2 flex items-center gap-1.5 text-caption font-semibold text-oxlyc-ink">
          <IconPhoto size={15} aria-hidden="true" />
          {t('libraries.prompt.cover.title')}
          <span className="font-normal text-oxlyc-ink-40">{t('libraries.prompt.cover.optional')}</span>
        </div>
        {cover ? (
          <div className="relative mb-2 h-28 overflow-hidden rounded-oxlyc-sm bg-oxlyc-ink-05">
            {cover.type === 'video' ? <PromptCoverVideo src={cover.url} playing className="size-full object-cover" /> : <img src={cover.url} alt={cover.title || title || t('libraries.prompt.cover.title')} className="size-full object-cover" />}
            <button type="button" onClick={() => setCover(null)} aria-label={t('libraries.prompt.cover.remove')} className="absolute right-1.5 top-1.5 grid size-7 place-items-center rounded-full bg-oxlyc-overlay-chip text-oxlyc-paper hover:bg-oxlyc-overlay-chip-strong">
              <DotMatrixIcon name="close" size={15} />
            </button>
          </div>
        ) : null}
        <div className="grid grid-cols-2 gap-2">
          <label className={cn('prompt-library-action inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 text-caption', uploadingCover && 'pointer-events-none opacity-50')}>
            <IconUpload size={15} />
            {uploadingCover ? t('libraries.prompt.cover.uploading') : t('libraries.prompt.cover.uploadLocal')}
            <input type="file" accept={promptType === 'video' ? 'image/*,video/*' : 'image/*'} className="absolute size-px overflow-hidden opacity-0" disabled={uploadingCover} onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void uploadCover(file); event.currentTarget.value = '' }} />
          </label>
          <button type="button" onClick={() => setCoverBrowserOpen(true)} className="prompt-library-action inline-flex h-9 items-center justify-center gap-1.5 text-caption">
            <IconPhotoPlus size={15} />
            {t('libraries.prompt.cover.browseAssets')}
          </button>
        </div>
      </div>

      <div className={cn('flex flex-wrap items-center gap-2 mt-2.5')}>
        {error ? <span className={cn('min-w-0 flex-1 text-micro text-oxlyc-danger')}>{error}</span> : null}
        <span className={cn('min-w-4 flex-1')} />
        <button
          type="button"
          onClick={onCancel}
          className={cn(
            'prompt-library-action inline-flex items-center gap-2 h-8 px-3 cursor-pointer text-caption',
          )}
        >
          <DotMatrixIcon name="close" size={16} />
          {t('libraries.prompt.composer.cancel')}
        </button>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={saving || uploadingCover}
          className={cn(
            'prompt-library-action prompt-library-action--primary inline-flex items-center gap-2 h-8 px-3.5 cursor-pointer text-caption font-medium disabled:opacity-50',
          )}
        >
          <DotMatrixIcon name="check" size={18} />
          {initial ? t('libraries.prompt.composer.save') : t('libraries.prompt.composer.saveToMine')}
        </button>
      </div>
      {coverBrowserOpen ? (
        <PromptCoverAssetDialog
          promptType={promptType}
          onPick={(asset) => setCover({ url: asset.renderUrl, title: asset.name, type: asset.kind === 'video' ? 'video' : 'image' })}
          onClose={() => setCoverBrowserOpen(false)}
        />
      ) : null}
    </div>
  )
}

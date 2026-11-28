import React from 'react'
import { useTranslation } from 'react-i18next'
import { DesignTextarea, WorkbenchButton } from '../../design'
import {
  DEFAULT_CHARACTER_TURNAROUND_PROMPT,
  readCharacterTurnaroundPrompt,
  resetCharacterTurnaroundPrompt,
  writeCharacterTurnaroundPrompt,
} from '../generationCanvas/fixation/characterTurnaroundPromptPreference'
import {
  DEFAULT_SCENE_TURNAROUND_PROMPT,
  readSceneTurnaroundPrompt,
  resetSceneTurnaroundPrompt,
  writeSceneTurnaroundPrompt,
} from '../generationCanvas/fixation/sceneTurnaroundPromptPreference'

type PromptPresetEditorProps = {
  titleId: string
  translationKey: 'characterTurnaround' | 'sceneTurnaround'
  defaultPrompt: string
  readPrompt: () => string
  writePrompt: (value: string) => string
  resetPrompt: () => string
  className?: string
}

function PromptPresetEditor({
  titleId,
  translationKey,
  defaultPrompt,
  readPrompt,
  writePrompt,
  resetPrompt,
  className = '',
}: PromptPresetEditorProps): JSX.Element {
  const { t } = useTranslation()
  const [savedPrompt, setSavedPrompt] = React.useState(readPrompt)
  const [draft, setDraft] = React.useState(savedPrompt)
  const dirty = draft !== savedPrompt
  const invalid = !draft.trim()

  const save = (): void => {
    const stored = writePrompt(draft)
    setDraft(stored)
    setSavedPrompt(stored)
  }

  const restore = (): void => {
    const restored = resetPrompt()
    setDraft(restored)
    setSavedPrompt(restored)
  }

  const key = `settings.creationPresets.${translationKey}`
  return (
    <section aria-labelledby={titleId} className={className}>
      <h3 id={titleId} className="mb-1 text-body-sm font-medium text-oxlyc-ink">
        {t(`${key}.title`)}
      </h3>
      <p className="mb-3 text-caption leading-relaxed text-oxlyc-ink-40">{t(`${key}.hint`)}</p>
      <DesignTextarea
        value={draft}
        onChange={(event) => setDraft(event.currentTarget.value)}
        autosize={false}
        rows={16}
        aria-label={t(`${key}.fieldAria`)}
        className="font-mono"
      />
      {invalid ? (
        <div className="mt-2 text-caption text-oxlyc-danger">{t(`${key}.required`)}</div>
      ) : (
        <div className="mt-2 text-caption text-oxlyc-ink-40">
          {dirty ? t(`${key}.unsaved`) : savedPrompt === defaultPrompt ? t(`${key}.usingDefault`) : t(`${key}.saved`)}
        </div>
      )}
      <div className="mt-4 flex items-center gap-2">
        <WorkbenchButton variant="primary" disabled={!dirty || invalid} onClick={save}>
          {t(`${key}.save`)}
        </WorkbenchButton>
        <WorkbenchButton variant="default" disabled={savedPrompt === defaultPrompt && !dirty} onClick={restore}>
          {t(`${key}.restore`)}
        </WorkbenchButton>
      </div>
    </section>
  )
}

export function CreationPresetsSection(): JSX.Element {
  const { t } = useTranslation()

  return (
    <div data-settings-section="creation-presets">
      <h2 className="mb-2 text-title font-medium text-oxlyc-ink">{t('settings.creationPresets.title')}</h2>
      <p className="mb-5 text-caption leading-relaxed text-oxlyc-ink-40">{t('settings.creationPresets.hint')}</p>

      <PromptPresetEditor
        titleId="character-turnaround-prompt-title"
        translationKey="characterTurnaround"
        defaultPrompt={DEFAULT_CHARACTER_TURNAROUND_PROMPT}
        readPrompt={readCharacterTurnaroundPrompt}
        writePrompt={writeCharacterTurnaroundPrompt}
        resetPrompt={resetCharacterTurnaroundPrompt}
      />
      <PromptPresetEditor
        titleId="scene-turnaround-prompt-title"
        translationKey="sceneTurnaround"
        defaultPrompt={DEFAULT_SCENE_TURNAROUND_PROMPT}
        readPrompt={readSceneTurnaroundPrompt}
        writePrompt={writeSceneTurnaroundPrompt}
        resetPrompt={resetSceneTurnaroundPrompt}
        className="mt-8 border-t border-oxlyc-line-soft pt-8"
      />
    </div>
  )
}

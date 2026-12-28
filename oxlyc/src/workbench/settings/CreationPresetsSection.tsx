import React from 'react'
import { IconPhoto, IconUser } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { DesignModal, DesignTextarea, WorkbenchButton } from '../../design'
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

const presets = {
  characterTurnaround: {
    icon: IconUser,
    defaultPrompt: DEFAULT_CHARACTER_TURNAROUND_PROMPT,
    read: readCharacterTurnaroundPrompt,
    write: writeCharacterTurnaroundPrompt,
    reset: resetCharacterTurnaroundPrompt,
  },
  sceneTurnaround: {
    icon: IconPhoto,
    defaultPrompt: DEFAULT_SCENE_TURNAROUND_PROMPT,
    read: readSceneTurnaroundPrompt,
    write: writeSceneTurnaroundPrompt,
    reset: resetSceneTurnaroundPrompt,
  },
}

function PromptPresetButton({ preset }: { preset: keyof typeof presets }): React.JSX.Element {
  const { t } = useTranslation()
  const { icon: Icon, defaultPrompt, read, write, reset } = presets[preset]
  const key = `settings.creationPresets.${preset}`
  const [opened, setOpened] = React.useState(false)
  const [saved, setSaved] = React.useState('')
  const [draft, setDraft] = React.useState('')
  const statusId = React.useId()
  const dirty = draft.trim() !== saved
  const invalid = !draft.trim()

  const open = () => {
    const current = read()
    setSaved(current)
    setDraft(current)
    setOpened(true)
  }

  const save = () => {
    if (invalid || !dirty) return
    // Restore is a draft edit too. Cancel or Escape always leaves the saved prompt untouched.
    if (draft.trim() === defaultPrompt) reset()
    else write(draft)
    setOpened(false)
  }

  return <>
    <WorkbenchButton aria-haspopup="dialog" onClick={open}>
      <Icon aria-hidden="true" />{t(`${key}.label`)}
    </WorkbenchButton>
    <DesignModal opened={opened} onClose={() => setOpened(false)} closeOnClickOutside={!dirty}
      title={t(`${key}.title`)} centered zIndex={9100} size={580}
      closeButtonProps={{ 'aria-label': t('common.close') }}>
      <DesignTextarea
        data-autofocus
        aria-label={t(`${key}.fieldAria`)}
        aria-describedby={statusId}
        aria-invalid={invalid}
        value={draft}
        onChange={event => setDraft(event.currentTarget.value)}
        autosize={false}
        rows={9}
        styles={{ input: { height: 'clamp(104px, 32dvh, 232px)', resize: 'none', lineHeight: 1.6 } }}
      />
      <div id={statusId} role="status" className={`mt-2 text-caption ${invalid ? 'text-oxlyc-danger' : 'text-oxlyc-ink-60'}`}>
        {t(`settings.creationPresets.${invalid ? 'required' : dirty ? 'unsaved' : saved === defaultPrompt ? 'usingDefault' : 'custom'}`)}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        <WorkbenchButton className="oxlyc-feedback__button mr-auto" disabled={draft === defaultPrompt} onClick={() => setDraft(defaultPrompt)}>
          {t('settings.creationPresets.restore')}
        </WorkbenchButton>
        <WorkbenchButton className="oxlyc-feedback__button" onClick={() => setOpened(false)}>{t('common.cancel')}</WorkbenchButton>
        <WorkbenchButton className="oxlyc-feedback__button oxlyc-feedback__button--primary" disabled={invalid || !dirty} onClick={save}>{t('common.save')}</WorkbenchButton>
      </div>
    </DesignModal>
  </>
}

export function CreationPresetsSection(): React.JSX.Element {
  const { t } = useTranslation()
  const titleId = React.useId()
  return (
    <section aria-labelledby={titleId} data-settings-section="creation-presets"
      className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-oxlyc-line pb-5">
      <div>
        <h2 id={titleId} className="text-base font-semibold text-oxlyc-ink">{t('settings.creationPresets.title')}</h2>
        <p className="mt-1 text-caption text-oxlyc-ink-60">{t('settings.creationPresets.hint')}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <PromptPresetButton preset="characterTurnaround" />
        <PromptPresetButton preset="sceneTurnaround" />
      </div>
    </section>
  )
}

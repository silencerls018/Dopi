import React from 'react'
import { useTranslation } from 'react-i18next'
import {
  addUserPrompt as apiAdd,
  deleteUserPrompt as apiDelete,
  fetchUserPrompts,
  syncSharedPrompts,
  updateUserPrompt as apiUpdate,
  type LibraryPrompt,
  type PromptMediaType,
  type PromptReferenceImage,
} from '../api/promptLibraryApi'

type State = { items: LibraryPrompt[]; loading: boolean; error: string | null }

// 模块级缓存:面板反复开关不重拉(我的库写操作后即刷新这份)。
let cached: LibraryPrompt[] | null = null

export type UserPromptDraft = {
  title?: string
  prompt: string
  promptType: PromptMediaType
  cover?: { url: string; type: 'image' | 'video' } | null
  referenceImages?: PromptReferenceImage[]
}

export type UseUserPrompts = State & {
  reload: () => void
  add: (draft: UserPromptDraft) => Promise<void>
  update: (id: string, patch: Partial<UserPromptDraft>) => Promise<void>
  remove: (id: string) => Promise<void>
  sync: (remote: string) => Promise<{ added: number; updated: number; preserved: number; pushed: number; conflicts: number; branch: string }>
}

/** 我的库(用户级)数据 + CRUD;首次打开拉取,写操作后用返回的全量刷新缓存。 */
export function useUserPrompts(opened: boolean): UseUserPrompts {
  const { t } = useTranslation()
  const [state, setState] = React.useState<State>({ items: cached ?? [], loading: false, error: null })

  const apply = React.useCallback((items: LibraryPrompt[]) => {
    cached = items
    setState({ items, loading: false, error: null })
  }, [])

  const load = React.useCallback(
    (force: boolean) => {
      if (!force && cached) {
        setState({ items: cached, loading: false, error: null })
        return
      }
      setState((prev) => ({ ...prev, loading: true, error: null }))
      fetchUserPrompts()
        .then(apply)
        .catch((error: unknown) =>
          setState({
            items: cached ?? [],
            loading: false,
            error: error instanceof Error ? error.message : t('runtime.promptLibrary.loadFailed'),
          }),
        )
    },
    [apply, t],
  )

  React.useEffect(() => {
    if (opened) load(false)
  }, [opened, load])

  const add = React.useCallback(async (draft: UserPromptDraft) => apply(await apiAdd(draft)), [apply])
  const update = React.useCallback(
    async (id: string, patch: Partial<UserPromptDraft>) => apply(await apiUpdate(id, patch)),
    [apply],
  )
  const remove = React.useCallback(async (id: string) => apply(await apiDelete(id)), [apply])
  const sync = React.useCallback(async (remote: string) => {
    const result = await syncSharedPrompts(remote)
    React.startTransition(() => apply(result.prompts))
    return { added: result.added, updated: result.updated, preserved: result.preserved,
      pushed: result.pushed, conflicts: result.conflicts, branch: result.branch }
  }, [apply])

  return { ...state, reload: () => load(true), add, update, remove, sync }
}

import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import type { ModelOption, NodeKind } from './models'
import { filterHiddenOptionsByKind, preloadModelOptions, readCachedModelOptions, subscribeModelOptions } from './modelCatalogCache'

const EMPTY: ModelOption[] = []
const serverSnapshot = () => undefined

/** Inactive nodes share the catalog cache without mounting per-node health loaders/editors. */
export function useCachedModelOptions(kind: NodeKind): ModelOption[] {
  const read = useCallback(() => readCachedModelOptions(kind), [kind])
  const cached = useSyncExternalStore(subscribeModelOptions, read, serverSnapshot)
  useEffect(() => {
    if (cached === undefined) void preloadModelOptions(kind).catch(() => {})
  }, [cached, kind])
  return useMemo(() => cached ? filterHiddenOptionsByKind(cached, kind) : EMPTY, [cached, kind])
}

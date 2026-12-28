import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { GenerationCost } from '../../../../electron/shared/generationCost'
import { getDesktopBridge } from '../../../desktop/bridge'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { buildGenerationCostRequest, ManualCostRequired } from '../runner/generationCostRequest'

export type CostDisplay = GenerationCost | { state: 'loading' | 'uploading' | 'checking' | 'manual' }
type Preview = { value: CostDisplay; at: number }
const ttl = 90_000

/** No hover may upload files or submit a prompt. A TapNow quote additionally
 * carries a spend ticket. Updream shows the account estimate or its fallback first. */
export function useGenerationCost(node: GenerationCanvasNode, vendor: string, variants: number, enabled: boolean) {
  const ref = useRef<HTMLButtonElement>(null)
  const id = useId()
  const supported = vendor === 'tapnow' || vendor === 'runninghub' || vendor === 'oiioii' || (vendor === 'updream' && !!node.meta?.updreamModel)
  const api = enabled && supported ? getDesktopBridge()?.tasks?.previewCost : undefined
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [preview, setPreview] = useState<Preview>()
  const epoch = useRef(0)
  const working = useRef(false)
  const warmed = useRef(false)
  const revealed = useRef(false)
  const visible = !!api && (hover || focus || pinned)
  const invalidate = useCallback(() => {
    epoch.current++
    working.current = false
    revealed.current = false
  }, [])
  const reset = useCallback(() => {
    invalidate()
    setPreview(undefined)
    setPinned(false)
  }, [invalidate])
  useLayoutEffect(() => {
    reset()
    return invalidate
  }, [reset, invalidate, node.id, node.meta, node.prompt, vendor, api, variants])
  useLayoutEffect(() => {
    warmed.current = false
  }, [node.id, api, vendor])
  useEffect(() => {
    if (!api || vendor !== 'updream') return
    window.addEventListener('oxlyc-model-catalog-changed', reset)
    return () => window.removeEventListener('oxlyc-model-catalog-changed', reset)
  }, [api, vendor, reset])
  // A pointer-down may focus a button before even one frame of the estimate has
  // been painted. Never treat that click (or a first tap) as consent to upload/spend.
  useLayoutEffect(() => {
    revealed.current = false
    if (!visible || !preview || !['inputs', 'price', 'unavailable', 'manual'].includes(preview.value.state)) return
    let timer = 0
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        revealed.current = true
      }, 130)
    })
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [visible, preview])
  useEffect(() => {
    if (!api) return
    // Changes to a connected node need not re-render the destination composer.
    return useGenerationCanvasStore.subscribe((state, prev) => {
      if (state.nodes === prev.nodes && state.edges === prev.edges) return
      if (
        state.edges === prev.edges &&
        !state.edges.some(
          (edge) =>
            edge.target === node.id &&
            state.nodes.find((n) => n.id === edge.source) !== prev.nodes.find((n) => n.id === edge.source),
        )
      )
        return
      reset()
    })
  }, [api, node.id, reset])

  const load = useCallback(
    async (sendInputs = false, images = 0) => {
      if (!api || !supported || working.current) return
      const key = ++epoch.current
      working.current = true
      const update = (value: CostDisplay) => {
        if (epoch.current === key) setPreview({ value, at: Date.now() })
      }
      update({ state: !sendInputs ? 'loading' : images ? 'uploading' : 'checking' })
      try {
        if (vendor === 'updream' && node.kind === 'text') {
          update({ state: 'unavailable' })
          return
        }
        const built = await buildGenerationCostRequest(node.id)
        if (key !== epoch.current) return
        if (built.vendor !== vendor) {
          update({ state: 'manual' })
          return
        }
        update(await api({ vendor, request: built.request, variants, sendInputs }))
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError' && key === epoch.current) {
          setPreview(undefined)
          return
        }
        update(
          error instanceof ManualCostRequired
            ? { state: 'manual' }
            : {
                state: 'unavailable',
                message: error instanceof Error ? error.message : undefined,
              },
        )
      } finally {
        if (key === epoch.current) working.current = false
      }
    },
    [api, node.id, node.kind, vendor, supported, variants],
  )

  useEffect(() => {
    if (!api || preview || working.current || (!visible && (vendor !== 'tapnow' || warmed.current))) return
    // Warm once after editing settles. No repeated background polling while idle or typing.
    const timer = window.setTimeout(
      () => {
        if (document.hidden) return
        warmed.current = true
        void load()
      },
      visible ? 100 : 650,
    )
    return () => window.clearTimeout(timer)
  }, [api, preview, visible, vendor, load, node.meta, node.prompt])
  useEffect(() => {
    if (!preview || working.current) return
    const timer = window.setTimeout(reset, Math.max(0, preview.at + ttl - Date.now()))
    return () => window.clearTimeout(timer)
  }, [preview, reset])

  const dismiss = useCallback(() => {
    setHover(false)
    setFocus(false)
    setPinned(false)
  }, [])
  // null means the click was used for a quote, undefined means ordinary execution.
  function beforeGenerate(): string | null | undefined {
    if (!api) return undefined
    const value = preview?.value
    if (vendor === 'updream') {
      if (visible && revealed.current && preview && Date.now() - preview.at < ttl) {
        dismiss()
        reset()
        return undefined
      }
      setPinned(true)
      if (!working.current && (!preview || Date.now() - preview.at >= ttl)) void load()
      return null
    }
    if (vendor !== 'tapnow') return undefined
    if (value?.state === 'manual') return undefined
    if (
      value?.state === 'price' &&
      value.ticket &&
      !value.insufficient &&
      visible &&
      revealed.current &&
      preview &&
      Date.now() - preview.at < ttl
    ) {
      dismiss()
      reset()
      return value.ticket
    }
    setPinned(true)
    if (working.current) return null
    if (value?.state === 'inputs') {
      if (visible && revealed.current) void load(true, value.images)
    } else if (
      !value ||
      value.state === 'unavailable' ||
      (value.state === 'price' && (value.insufficient || !preview || Date.now() - preview.at >= ttl))
    ) {
      void load()
    }
    return null
  }
  const value = visible ? preview?.value : undefined
  const events = api
    ? {
        ref,
        'aria-describedby': value ? id : undefined,
        onPointerEnter: () => setHover(true),
        onPointerLeave: () => {
          setHover(false)
          if (!pinned) setFocus(false)
        },
        onFocus: () => setFocus(true),
        onBlur: () => {
          setFocus(false)
          setPinned(false)
        },
        onKeyDown: (e: React.KeyboardEvent) => {
          if (e.key === 'Escape') dismiss()
        },
      }
    : {}
  return { active: !!api, beforeGenerate, dismiss, events, bubble: value ? { id, anchor: ref, value, pinned, advisory: vendor === 'updream' } : null }
}

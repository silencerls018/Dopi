import { forwardRef, useEffect, useState, type IframeHTMLAttributes } from 'react'
import { requestParent } from './parent-bridge'

/** Keep the upstream picker and its ref/source checks, with an honest recovery UI. */
export const SkillHubFrame = forwardRef<HTMLIFrameElement, IframeHTMLAttributes<HTMLIFrameElement>>(
  function SkillHubFrame(props, ref) {
    const [attempt, setAttempt] = useState(0)
    const [state, setState] = useState<'loading' | 'loaded' | 'slow' | 'error'>('loading')
    useEffect(() => {
      setState('loading')
      const timeout = window.setTimeout(() => setState(value => value === 'loading' ? 'slow' : value), 15_000)
      return () => clearTimeout(timeout)
    }, [attempt, props.src])
    return <>
      <iframe {...props} key={attempt} ref={ref} onLoad={event => { setState('loaded'); props.onLoad?.(event) }} onError={event => { setState('error'); props.onError?.(event) }} />
      <div className="absolute bottom-0 inset-x-0 flex flex-wrap items-center gap-3 border-t bg-background/95 p-2 text-xs" role="status">
        <span>{state === 'loading' ? '正在加载技能中心…' : state === 'slow' ? '加载时间较长，可重试或在浏览器中打开。' : state === 'error' ? '技能中心加载失败。' : '技能中心'}</span>
        <button type="button" className="underline" onClick={() => setAttempt(value => value + 1)}>重试</button>
        <button type="button" className="underline" onClick={() => void requestParent('open-external', { url: 'https://hermes-agent.nousresearch.com/docs/skills' })}>在浏览器打开</button>
      </div>
    </>
  }
)

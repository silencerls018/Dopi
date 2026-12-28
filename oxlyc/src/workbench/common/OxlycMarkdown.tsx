import { memo, useMemo, type ComponentProps } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { MarkdownCodeBlock } from './MarkdownCodeBlock'

/**
 * Token-styled Markdown renderer (single source of truth — used by both the file
 * preview and the AI chat panel).
 *
 * react-markdown emits bare HTML tags that, after Tailwind's preflight reset,
 * render with no hierarchy — so every tag is explicitly mapped to design-system
 * tokens here (font sizes, ink ladder, mono code, accent links).
 *
 * `remark-gfm` enables GitHub-Flavored Markdown — **tables, strikethrough, task
 * lists, autolinks** — which LLM replies use constantly; without it a `| a | b |`
 * table renders as raw pipe text (2026-06-22 真机实测 bug). The extra `table/
 * thead/th/td/del/input` tags GFM emits are token-mapped below.
 *
 * `compact` tightens spacing + shrinks headings for narrow contexts like chat
 * bubbles; the default (doc) spacing suits the wider file-preview panel.
 */
function makeComponents(compact: boolean): Components {
  const pMy = compact ? 'my-1' : 'my-2'
  const hMt = compact ? 'mt-2.5' : 'mt-4'
  const hMb = compact ? 'mb-1' : 'mb-2'
  const h1 = compact ? 'text-title' : 'text-h2'
  const h2 = compact ? 'text-body' : 'text-title'
  const h3 = compact ? 'text-body-sm' : 'text-body'
  return {
    h1: ({ node: _n, ...p }) => <h1 className={`${h1} font-semibold leading-snug text-oxlyc-ink ${hMt} ${hMb} first:mt-0`} {...p} />,
    h2: ({ node: _n, ...p }) => <h2 className={`${h2} font-semibold leading-snug text-oxlyc-ink ${hMt} ${hMb} first:mt-0`} {...p} />,
    h3: ({ node: _n, ...p }) => <h3 className={`${h3} font-semibold leading-snug text-oxlyc-ink ${hMt} ${hMb} first:mt-0`} {...p} />,
    p: ({ node: _n, ...p }) => <p className={`min-w-0 max-w-full whitespace-normal [overflow-wrap:anywhere] text-body leading-relaxed text-oxlyc-ink-80 ${pMy}`} {...p} />,
    ul: ({ node: _n, className, ...p }) => {
      const isTask = /contains-task-list/.test(className || '')
      return <ul className={`${isTask ? 'list-none pl-1' : 'list-disc pl-5'} min-w-0 max-w-full [overflow-wrap:anywhere] ${pMy} text-body leading-relaxed text-oxlyc-ink-80`} {...p} />
    },
    ol: ({ node: _n, ...p }) => <ol className={`min-w-0 max-w-full list-decimal pl-5 [overflow-wrap:anywhere] ${pMy} text-body leading-relaxed text-oxlyc-ink-80`} {...p} />,
    li: ({ node: _n, className, ...p }) => <li className={`my-0.5 min-w-0 max-w-full [overflow-wrap:anywhere] ${/task-list-item/.test(className || '') ? 'list-none' : ''}`.trim()} {...p} />,
    a: ({ node: _n, ...p }) => <a className="text-oxlyc-accent underline underline-offset-2 [overflow-wrap:anywhere]" target="_blank" rel="noreferrer" {...p} />,
    blockquote: ({ node: _n, ...p }) => <blockquote className={`border-l-2 border-oxlyc-line pl-3 ${pMy} text-oxlyc-ink-60`} {...p} />,
    hr: ({ node: _n, ...p }) => <hr className="border-oxlyc-line my-3" {...p} />,
    strong: ({ node: _n, ...p }) => <strong className="font-semibold text-oxlyc-ink" {...p} />,
    del: ({ node: _n, ...p }) => <del className="line-through text-oxlyc-ink-60" {...p} />,
    code: ({ node: _n, className, children, ...p }) => {
      const isBlock = String(className || '').includes('language-')
      return isBlock
        ? <code className={`whitespace-pre-wrap break-words [overflow-wrap:anywhere] font-oxlyc-mono text-caption ${className || ''}`.trim()} {...p}>{children}</code>
        : <code className="font-oxlyc-mono text-caption bg-oxlyc-ink-05 rounded-oxlyc-sm px-1 py-0.5 [overflow-wrap:anywhere]" {...p}>{children}</code>
    },
    pre: ({ node: _n, ...p }) => <MarkdownCodeBlock {...p} className={pMy} />,
    // GFM 表格：固定在聊天列宽内，单元格内容强制换行，不再要求横向拖动。
    table: ({ node: _n, ...p }) => (
      <div className={`${pMy} min-w-0 max-w-full overflow-x-hidden`}>
        <table className="w-full table-fixed text-caption border-collapse" {...p} />
      </div>
    ),
    thead: ({ node: _n, ...p }) => <thead className="border-b border-oxlyc-line" {...p} />,
    th: ({ node: _n, ...p }) => <th className="whitespace-normal break-words [overflow-wrap:anywhere] px-2 py-1 text-left font-semibold text-oxlyc-ink border border-oxlyc-line" {...p} />,
    td: ({ node: _n, ...p }) => <td className="whitespace-normal break-words [overflow-wrap:anywhere] px-2 py-1 text-oxlyc-ink-80 border border-oxlyc-line align-top" {...p} />,
    // 任务清单复选框（GFM 输出 disabled input）：token 强调色 + 与文字对齐。
    input: ({ node: _n, ...p }) => <input className="mr-1.5 align-middle accent-oxlyc-accent" {...p} disabled />,
  }
}

const docComponents = makeComponents(false)
const compactComponents = makeComponents(true)
// 模块级常量：避免会渲染的那几次给 ReactMarkdown 传新数组引用（触发其内部 effect 重跑）。
const REMARK_PLUGINS = [remarkGfm]

// memo（P0 流式卡顿）：props 仅 children:string + compact:boolean（原始值，默认浅比较即可）。
// 流式时只有「正在吐字那条」的 children 在变 → 它照常重渲重 parse；已 done 的历史气泡 children
// 不变 → memo 跳过，不再每个 token 帧陪绑重新 mdast 解析整段累积全文（这是「对话越长越卡」的放大器）。
export const OxlycMarkdown = memo(function OxlycMarkdown({
  children,
  compact = false,
  components,
  remarkPlugins,
}: {
  children: string
  compact?: boolean
  /** Scoped consumers can add real resource links while keeping shared Markdown formatting. */
  components?: Components
  remarkPlugins?: ComponentProps<typeof ReactMarkdown>['remarkPlugins']
}): React.JSX.Element {
  const resolvedComponents = useMemo(() => ({ ...(compact ? compactComponents : docComponents), ...components }), [compact, components])
  const resolvedPlugins = useMemo(() => remarkPlugins?.length ? [...REMARK_PLUGINS, ...remarkPlugins] : REMARK_PLUGINS, [remarkPlugins])
  return (
    <div className="min-w-0 max-w-full overflow-x-hidden break-words [overflow-wrap:anywhere]">
      <ReactMarkdown remarkPlugins={resolvedPlugins} components={resolvedComponents}>
        {children}
      </ReactMarkdown>
    </div>
  )
})

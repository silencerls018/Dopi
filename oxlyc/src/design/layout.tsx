import { type HTMLAttributes, type ReactNode } from 'react'
import { cn } from '../utils/cn'

export type DesignPageShellProps = HTMLAttributes<HTMLDivElement> & {
  children?: ReactNode
}

export function DesignPageShell({ children, className, ...props }: DesignPageShellProps): React.JSX.Element {
  const rootClassName = cn('tc-design-page-shell', 'min-h-screen bg-oxlyc-bg font-oxlyc-sans text-oxlyc-ink', className)

  return (
    <div {...props} className={rootClassName}>
      {children}
    </div>
  )
}

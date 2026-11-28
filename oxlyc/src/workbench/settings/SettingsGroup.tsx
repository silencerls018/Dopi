import React from 'react'

export function SettingsGroup({ title, children }: { title: string; children: React.ReactNode }): JSX.Element {
  const id = React.useId()
  return <section aria-labelledby={id} className="mb-6 rounded-oxlyc-lg border border-oxlyc-line bg-oxlyc-paper p-5">
    <h2 id={id} className="mb-5 text-body font-semibold text-oxlyc-ink">{title}</h2>
    <div className="[&>div:first-child]:mt-0 [&>div:first-child]:border-t-0 [&>div:first-child]:pt-0">{children}</div>
  </section>
}

import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { PortableRuntimeSourcePicker } from './PortableRuntimeSourcePicker'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

describe('portable runtime download source choice', () => {
  it('exposes both sources and the persisted selection to assistive technology', () => {
    const html = renderToStaticMarkup(<PortableRuntimeSourcePicker source="cnb" disabled={false} onChange={vi.fn()} />)
    expect(html).toContain('role="radiogroup" aria-label="portableRuntime.source"')
    expect(html).toMatch(/aria-checked="false"[^>]*>GitHub<\/button>/)
    expect(html).toMatch(/aria-checked="true"[^>]*>CNB<\/button>/)
  })

  it('defaults to GitHub and disables both choices during a runtime operation', () => {
    const html = renderToStaticMarkup(<PortableRuntimeSourcePicker disabled onChange={vi.fn()} />)
    expect(html).toMatch(/aria-checked="true" disabled=""[^>]*>GitHub<\/button>/)
    expect(html).toMatch(/aria-checked="false" disabled=""[^>]*>CNB<\/button>/)
  })
})

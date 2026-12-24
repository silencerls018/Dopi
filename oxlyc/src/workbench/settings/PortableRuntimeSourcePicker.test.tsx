import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { PortableRuntimeSourcePicker } from './PortableRuntimeSourcePicker'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

describe('portable runtime download source choice', () => {
  it('exposes both sources and the persisted selection to assistive technology', () => {
    const html = renderToStaticMarkup(<PortableRuntimeSourcePicker source="github" disabled={false} onChange={vi.fn()} />)
    expect(html).toContain('role="radiogroup" aria-label="portableRuntime.source"')
    expect(html).toMatch(/aria-checked="true"[^>]*>GitHub<\/button>/)
    expect(html).toMatch(/aria-checked="false"[^>]*>CNB<\/button>/)
  })

  it('defaults to CNB and disables both choices during a runtime operation', () => {
    const html = renderToStaticMarkup(<PortableRuntimeSourcePicker disabled onChange={vi.fn()} />)
    expect(html).toMatch(/aria-checked="false" disabled=""[^>]*>GitHub<\/button>/)
    expect(html).toMatch(/aria-checked="true" disabled=""[^>]*>CNB<\/button>/)
  })
})

import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MantineProvider } from '@mantine/core'
import { describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { ScreenshotHotkeyControls } from './ScreenshotHotkeySection'

const enabled = { enabled: true, accelerator: 'Alt+Shift+Q', registered: true, screenAccess: 'granted' }

function render(props: Partial<React.ComponentProps<typeof ScreenshotHotkeyControls>>) {
  return renderToStaticMarkup(
    <MantineProvider>
      <ScreenshotHotkeyControls status={enabled} mac={false} failed={null} busy={false} run={vi.fn()} {...props} />
    </MantineProvider>,
  )
}

describe('global screenshot hotkey controls', () => {
  it('locks the toggle while reading, and offers retry on a failed read', () => {
    const busy = render({ status: null, busy: true })
    expect(busy).toMatch(/<input[^>]+disabled=""/)
    expect(busy).not.toContain('data-screenshot-accelerator')
    const failed = render({ status: null, failed: { kind: 'load' } })
    expect(failed).toMatch(/<input[^>]+disabled=""/)
    expect(failed).toContain(i18n.t('settings.general.screenshotLoadFailed'))
    expect(failed).toContain(i18n.t('common.retry'))
  })

  it('shows no shortcut controls or permission warning when disabled', () => {
    const off = render({ mac: true, status: { ...enabled, enabled: false, registered: false, screenAccess: 'denied' } })
    expect(off).not.toContain('data-screenshot-accelerator')
    expect(off).not.toContain('data-screenshot-warning')
    expect(off).not.toMatch(/<input[^>]+disabled=""/)
  })

  it('shows readable Windows and Linux chords without changing the Electron accelerators', () => {
    const html = render({ status: { ...enabled, screenAccess: 'unknown' } })
    for (const key of ['Q', 'S', 'A']) expect(html).toContain('Alt + Shift + ' + key)
    expect(html).toContain('Ctrl + Alt + Q')
    expect(html).toContain('data-screenshot-accelerator="CommandOrControl+Alt+Q"')
    expect(html).not.toMatch(/[⌥⇧⌘]/)
    expect(html).not.toContain('data-screenshot-warning="permission"')
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
  })

  it('maps macOS modifiers and reports denied permission independently of registration', () => {
    const html = render({ mac: true, status: { ...enabled, screenAccess: 'denied', registered: false } })
    expect(html).toContain('⌥⇧Q')
    expect(html).toContain('⌘⌥Q')
    expect(html).toContain('data-screenshot-warning="permission"')
    expect(html).toContain('data-screenshot-warning="taken"')
    expect(html).toContain(i18n.t('settings.general.screenshotOpenSettings'))
    expect(html).toContain(i18n.t('common.retry'))
  })

  it('keeps the last confirmed shortcut selected if changing it fails', () => {
    const html = render({ failed: { kind: 'save', enabled: true, accelerator: 'Alt+Shift+S' } })
    expect(html).toMatch(/data-screenshot-accelerator="Alt\+Shift\+Q"[^>]+aria-pressed="true"/)
    expect(html).toMatch(/data-screenshot-accelerator="Alt\+Shift\+S"[^>]+aria-pressed="false"/)
    expect(html).toContain(i18n.t('settings.general.screenshotSaveFailed'))
    expect(html).toContain(i18n.t('common.retry'))
  })
})

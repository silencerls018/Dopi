import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TextApiSelection } from '../../../electron/catalog/textApiSelectionContract'

const select = vi.hoisted(() => ({ props: null as null | { options: Array<{ value: string; disabled?: boolean; trailing?: string }>; onChange: (value: string) => void } }))
const compatibility = vi.hoisted(() => ({ enabled: false, loaded: true }))
vi.mock('./nativeTextCompatibility', () => ({ useNativeTextCompatibility: () => compatibility }))
vi.mock('../../design', () => ({ OxlycSelect: (props: typeof select.props) => { select.props = props; return null } }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
import { TextApiPicker } from './TextApiSettings'
import { textApiId } from './textApiState'

const old = { vendorKey: 'qoder-agent', modelKey: 'qoder-agent' }
const api = { vendorKey: 'my-api', modelKey: 'text-model' }
const data = { choices: [{ ...old, label: 'Qoder legacy', available: true }, { ...api, label: 'My API', available: true }], selected: old, effective: old } as TextApiSelection
beforeEach(() => { select.props = null; compatibility.enabled = false })
describe('ordinary and compatibility text APIs', () => {
  it('keeps a historical selection visible but disabled even with an older backend', () => {
    const change = vi.fn()
    renderToStaticMarkup(<TextApiPicker data={data} value={old} onChange={change} />)
    expect(select.props?.options.find(option => option.value === textApiId(old))).toMatchObject({ disabled: true, trailing: 'settings.connections.canvasAgents.compatibilityDisabledTextApi' })
    expect(select.props?.options.find(option => option.value === textApiId(api))).toMatchObject({ disabled: false })
    select.props?.onChange(textApiId(old)); expect(change).not.toHaveBeenCalled()
    select.props?.onChange(textApiId(api)); expect(change).toHaveBeenCalledWith(api)
  })
  it('offers only ordinary APIs when no retired entry is currently selected', () => {
    renderToStaticMarkup(<TextApiPicker data={data} value={api} onChange={vi.fn()} />)
    expect(select.props?.options.map(option => option.value)).toEqual([textApiId(api)])
  })
  it('restores available legacy choices only while compatibility is explicitly enabled', () => {
    compatibility.enabled = true
    const change = vi.fn()
    renderToStaticMarkup(<TextApiPicker data={data} value={old} onChange={change} />)
    expect(select.props?.options.find(option => option.value === textApiId(old))).toMatchObject({ disabled: false })
    select.props?.onChange(textApiId(old)); expect(change).toHaveBeenCalledWith(old)
  })
})

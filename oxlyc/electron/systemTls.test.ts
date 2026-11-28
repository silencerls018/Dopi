import { expect, it, vi } from 'vitest'
import { initializeSystemTlsTrust } from './systemTls'

it('retains configured roots and adds only certificates trusted by the operating system', () => {
  const setDefaultCACertificates = vi.fn()
  initializeSystemTlsTrust({
    getCACertificates: type => type === 'default' ? ['public-ca', 'custom-ca'] : ['custom-ca', 'os-proxy-ca'],
    setDefaultCACertificates,
  })
  expect(setDefaultCACertificates).toHaveBeenCalledWith(['public-ca', 'custom-ca', 'os-proxy-ca'])
})

it('keeps the existing TLS behavior on runtimes without system-certificate APIs', () => {
  expect(() => initializeSystemTlsTrust({})).not.toThrow()
})

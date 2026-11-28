import tls from 'node:tls'

type CertificateStore = {
  getCACertificates?: (type: 'default' | 'system') => string[]
  setDefaultCACertificates?: (certificates: string[]) => void
}

/** Keep certificate verification enabled and include roots the OS already trusts.
 * Call before creating HTTPS agents; Node otherwise omits Windows's trusted proxy CA. */
export function initializeSystemTlsTrust(store: CertificateStore = tls as CertificateStore): void {
  if (!store.getCACertificates || !store.setDefaultCACertificates) return
  const certificates = [...new Set([
    ...store.getCACertificates('default'),
    ...store.getCACertificates('system'),
  ])]
  store.setDefaultCACertificates(certificates)
}

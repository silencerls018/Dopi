import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QRCodeSVG } from 'qrcode.react'

export function musicSyncQrImage(url: string): string {
  const qr = createElement(QRCodeSVG, { value: url, size: 208, marginSize: 4, xmlns: 'http://www.w3.org/2000/svg' })
  return 'data:image/svg+xml;base64,' + Buffer.from(renderToStaticMarkup(qr)).toString('base64')
}

import { assetText } from './assetText'
import React from 'react'
import reader from './rules/masterTableReader.js.txt?raw'

// The imported document can supply markup and data. Only the bundled reader
// runs, in an opaque frame without network or access to the desktop bridge.
function referenceDocument(html: string) {
  const content = document.createElement('template')
  content.innerHTML = html
  const allowed = new Set(
    'a abbr article aside b blockquote br button caption code col colgroup dd details dialog div dl dt em fieldset figcaption figure footer h1 h2 h3 h4 h5 header hr i img input label li main mark nav ol optgroup option p pre section select small span strong style sub summary sup table tbody td template textarea th thead time tr ul'.split(
      ' ',
    ),
  )
  function clean(root: DocumentFragment) {
    for (const el of Array.from(root.querySelectorAll('*'))) {
      const tag = el.localName
      const json = tag === 'script' && el.id === 'group-data' && el.getAttribute('type') === 'application/json'
      if (!allowed.has(tag) && !json) {
        el.remove()
        continue
      }
      for (const name of el.getAttributeNames()) {
        const value = el.getAttribute(name) || ''
        if (
          /^(?:id|class|title|alt|role|type|value|checked|hidden|for|open|selected|placeholder|colspan|rowspan|style|aria-[\w-]+|data-[\w-]+)$/i.test(
            name,
          )
        )
          continue
        if (tag === 'a' && name === 'href' && value.startsWith('#')) continue
        if (tag === 'img' && name === 'src' && /^data:image\/(?:png|jpeg|gif|webp|avif|bmp);base64,/i.test(value))
          continue
        el.removeAttribute(name)
      }
      if (tag === 'template') clean((el as HTMLTemplateElement).content)
    }
  }
  clean(content.content)
  const nonce = crypto.randomUUID().replace(/-/g, '')
  const useReader =
    content.content.querySelector('#group-data') &&
    content.content.querySelector('#directory') &&
    content.content.querySelector('#prompt')
  const policy = `default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'nonce-${nonce}'; form-action 'none'; base-uri 'none'`
  return (
    '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    policy +
    '">' +
    content.innerHTML +
    (useReader ? '<script nonce="' + nonce + '">' + reader + '</script>' : '')
  )
}

export function HtmlReference({ source, close }: { source: { name: string; html: string }; close: () => void }) {
  const src = React.useMemo(() => referenceDocument(source.html), [source.html])
  return (
    <section className="drama-original">
      <header>
        <strong>{source.name}</strong>
        <button onClick={close}>{assetText('返回资产库')}</button>
      </header>
      <iframe title={source.name} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={src} />
    </section>
  )
}

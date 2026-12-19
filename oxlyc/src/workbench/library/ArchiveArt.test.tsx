import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { ArchiveArtDefs } from './ArchiveArt'

it('renders archive illustrations as SVG images scoped to this card', () => {
  const markup = renderToStaticMarkup(<ArchiveArtDefs prefix="sample-" />)
  const images = markup.match(/<image [^>]+>/g) ?? []
  expect(images).toHaveLength(7)
  for (const shot of [1, 2, 3, 5, 6, 7, 8]) {
    const image = images.find(tag => tag.includes('id="sample-s' + shot + '"'))
    expect(image).toContain('href="')
    expect(image).toContain('shot-' + shot + '.jpg')
  }
})

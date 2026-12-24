import type { FlowStyle } from '../generationCanvas/components/connectionHighlightPreference'

// Fine outlines remain legible when animation is disabled.
const paths: Record<FlowStyle, string> = {
  off: 'M4.5 4.5l15 15 M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Z',
  stream: 'M2 12h12 M6 8h5 M8 16h3 M21 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Z',
  pulse: 'M1 12h5l3-8 5 16 3-8h6',
  veil: 'M1 15C5-4 17 28 23 9 M1 15C8 1 17 23 23 9 M1 15C9 15 14 4 23 9',
  fireflies: 'M9 4q.5 7 7 8-6.5.5-7 8-.5-7-7-8 6.5-.5 7-8Z M18 2v6m-3-3h6 M18 16v4m-2-2h4',
  ripple: 'M4.5 10c-8 4.5 1 9 7.5 9s15.5-4.5 7.5-9 M8.5 11c-7 4.5 14 4.5 7 0 M12 4v5',
  chime: 'M2 11v2 M6 6v12 M10 2v20 M14 8v8 M18 5v14 M22 10v4',
  prism: 'M3 10 12 2l9 8-9 12Z M3 10h18 M12 2l-4 8 4 12 4-12Z',
  koi: 'M22 9C16 1 7 7 2 19l5-2 1-5c4 3 11 2 14-3Z M8 12Q5 8 2 9q2 2 3 6 M14 14l-4 5 1-5 M17 9h.2',
}

export function FlowGlyph({ style }: { style: FlowStyle }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.55" strokeLinejoin="round" strokeLinecap="round">
    <path d={paths[style]} />
  </svg>
}

import type { FloralStyle } from './connectionThemes'
import { dot, mark, silk, type Pen, type Ink } from './connectionInk'

export function leaf(c: Pen) {
  mark(c, 'M0 0Q1 -6 5 -6L4 -7Q8 -7 13 -10Q12 -6 10 -4L11 -4Q7 1 0 0Z',
    silk(c, -10, 0, '#e1ef9c', '#61af7c', '#155550'), '#266354')
  mark(c, 'M0 0Q4 -2 10 -7M4 -2L5 -5M6 -3L8 -3', null, '#d7edac', .6)
}

export function rose(c: Pen, dark: boolean) {
  leaf(c)
  c.save()
  c.rotate(Math.PI - .1)
  leaf(c)
  c.restore()
  // Scalloped outer whorl, then overlapping curled petals and a rolled heart.
  const crimson = silk(c, -10, 10, '#ff8c7c', '#ee173d', '#79082d')
  const blush = silk(c, -7, 7, '#ffa88d', '#ff3d59', '#a80931')
  mark(c, 'M-7 -7Q-6 -11 -2 -10Q1 -12 5 -9Q10 -9 10 -4Q14 0 10 4Q9 9 4 9Q0 12 -4 10Q-9 10 -10 5Q-14 2 -11 -3Q-11 -7 -7 -7Z',
    crimson, dark ? '#ffc4a9' : '#9d1434', .85)
  mark(c, 'M-9 -4Q-1 -12 5 -7Q10 -4 8 3Q6 9 -1 8Q-11 6 -9 -4Z', '#8e072d')
  mark(c, 'M-9 0C-13 -7 -5 -8 -2 -8C-6 -6 -6 -2 -4 1Q-7 -2 -9 0Z M-3 -8C3 -12 10 -7 9 -3Q5 -6 2 -5Z',
    blush, '#ffaba0')
  mark(c, 'M-5 -4C-2 -9 5 -6 5 -2Q0 -5 -2 -1Q-3 1 0 3Q-7 2 -5 -4Z', crimson, '#ff8a86')
  mark(c, 'M-2 0C-2 -4 4 -3 3 0Q2 3 -1 2C4 0 0 -2 -2 0Z', '#ff8e7e')
  mark(c, 'M5 -5Q10 -1 6 3Q3 6 -2 4Q6 2 5 -5Z', blush, '#ff8e84')
  mark(c, 'M-10 -2C-5 -3 -5 3 1 4Q-5 9 -9 4Q-8 1 -10 -2Z', crimson, '#ff796f')
  mark(c, 'M-6 7Q-2 7 3 5Q8 4 9 1Q10 5 6 7Q1 12 -6 7Z', blush, '#ff8271')
}

function gold(c: Pen) {
  dot(c, 0, 0, 3.1, '#a04a2b')
  dot(c, 0, -.15, 2.6, silk(c, -2, 2.8, '#fffcdd', '#ffd27b', '#cd7d26'))
  dot(c, -.7, -1, .85, '#fffefa')
}

function knot(c: Pen, dark: boolean) {
  // Two silk cords alternate over and under at the crossings.
  const red = silk(c, -12, 10, '#ff9c67', '#ff2b3d', '#b30029')
  const cord = 'M0 5L-8 -2C-12 -6 -12 3 -8 0L0 -7C4 -11 -4 -11 0 -7L8 0C12 3 12 -6 8 -2L0 5C-3 8 3 8 0 5Z'
  const weave = 'M-4 -1L0 -5L4 -1L0 3Z'
  c.translate(0, -1)
  mark(c, 'M-1 5Q-2 10 -5 12L-1 13L0 7L1 13L5 12Q2 10 1 5Z', red, dark ? '#f8b074' : '#bd213c')
  mark(c, 'M-1 7L-3 12M1 7L3 12', null, '#ffd17b')
  mark(c, cord, null, dark ? '#ffbe7c' : '#a6132c', 3.5)
  mark(c, cord, null, red, 2.25)
  mark(c, weave, null, '#8e0c25', 3.4)
  mark(c, weave, null, '#ff4f45', 2.25)
  mark(c, 'M-6 2L-2 -2M3 -4L6 -1M-2 4L3 0', null, '#fa3847', 2.3)
  mark(c, 'M-8 -3L-5 -1M-4 -4L-2 -6M2 -6L6 -3M5 2L1 5M-2 7L2 7', null, '#ffcc77', 1)
  c.translate(0, -1)
  c.scale(.74, .74)
  gold(c)
}

function heart(c: Pen, dark: boolean) {
  const shape = 'M0 -6C-4 -13 -13 -9 -11 -2Q-10 3 -1 10Q0 11 1 10Q10 3 11 -2C13 -9 4 -13 0 -6Z'
  mark(c, shape, silk(c, -9, 10, '#ffd9ef', '#ff78ba', '#d12f78'), dark ? '#ffe9f6' : '#bd386c', 1)
  mark(c, 'M-9 -4C-9 -8 -3 -10 -1 -5C1 -1 -8 2 -9 -4Z', '#ffebf777')
  mark(c, 'M-8 -4Q-7 -7 -5 -7M4 -7Q6 -8 8 -6', null, '#fff9f7', 1.7)
  mark(c, 'M9 -1Q8 4 0 9Q6 3 9 -1Z', '#ffeab8')
  dot(c, -7, -.8, .88, '#fff')
}

function kitten(c: Pen, dark: boolean, time: number) {
  const fur = 'M-10 -2Q-11 -7 -10 -10Q-9 -12 -4 -7Q0 -8 4 -7Q9 -12 10 -10Q11 -7 10 -2C15 13 -15 13 -10 -2Z'
  mark(c, fur, silk(c, -8, 10, '#ffe0bc', '#fffdf7', '#ffdeb9'), dark ? '#fff4e0' : '#915542', 1.05)
  mark(c, 'M-10 -1Q-11 -7 -10 -10Q-9 -12 -4 -7L1 -7Q0 -2 -4 -3Q-8 -4 -10 -1Z', '#f6ad67')
  mark(c, 'M-9 -5L-9 -9L-6 -6Z M9 -5L9 -9L6 -6Z', '#eb8c86')
  mark(c, 'M-9 -9L-8 -6M7 -7L9 -9', null, '#ffd7bb', 1)
  const cocoa = '#633d39'
  const blink = time > 0 && Math.cos(time * 1.42 + .9) > .994
  for (const s of [-1, 1]) {
    dot(c, 6.6 * s, 2.5, 1.8, '#ffb6ab')
    if (!blink) {
      dot(c, 4 * s, -.5, 1.65, cocoa)
      dot(c, 4 * s - .45, -1.1, .6, '#fffaf2')
    }
  }
  if (blink) mark(c, 'M-6 0Q-4 -2 -2 0M2 0Q4 -2 6 0', null, cocoa, 1.3)
  mark(c, 'M-2 3Q-.7 4 0 2Q.7 4 2 3', null, cocoa, 1)
  mark(c, 'M-1.3 1L0 2.6L1.3 1Z', '#cf7172')
  mark(c, 'M-8 2L-12 1M-8 4L-12 5M8 2L12 1M8 4L12 5', null, dark ? '#cea07a' : '#965b48', 1)
}

export function petal(c: Pen, ink: Ink, edge: string) {
  mark(c, 'M0 1C-2 -1 -7 -7 -2 -11Q-1 -11 0 -9Q1 -11 2 -11C7 -7 2 -1 0 1Z', ink, edge)
  mark(c, 'M0 -1Q-3 -5 -2 -8Q0 -4 0 -1Z', '#fff9fd')
}

export function sakura(c: Pen, dark: boolean) {
  const pink = silk(c, -10, -.5, '#fffaf6', '#ffb6d2', '#e94683')
  const edge = dark ? '#fff2fa' : '#da6592'
  for (let i = 0; i < 5; i++) {
    petal(c, pink, edge)
    mark(c, 'M0 0L1 -4M0 0L-1 -3', null, '#a73865')
    dot(c, 1, -4, .85, '#ffef95')
    c.rotate(Math.PI * .4)
  }
  dot(c, 0, 0, 1.85, '#ffdc72')
  dot(c, -.35, -.4, .85, '#fffbd4')
}

export function floralEmblem(c: Pen, art: FloralStyle, dark: boolean, time: number): void {
  c.save()
  c.lineJoin = c.lineCap = 'round'
  switch (art) {
    case 'rose': rose(c, dark); break
    case 'crimson': knot(c, dark); break
    case 'heart': heart(c, dark); break
    case 'kitten': kitten(c, dark, time); break
    case 'sakura': sakura(c, dark); break
  }
  c.restore()
}

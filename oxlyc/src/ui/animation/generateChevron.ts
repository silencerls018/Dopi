/** @license
 * Chevron pattern adapted from TwinPeaksZigzagService.kt:
 * https://github.com/nola31/TwinPeaks-GlyphToy
 *
 * MIT License
 * Copyright (c) 2025 NOLA SYSTEMS
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
const firstRow = '0000100000001000000010000'
const rows = [
  '1000100010001000100010001',
  '0001110000011100000111000',
  '0011111000111110001111100',
  '0111011101110111011101110',
  '1110001111100011111000111',
  '1100000111000001110000011',
]

/** Two copies of the 24-row source pattern scroll through one circular viewport.
 * One CSS transform drives all dots together, without per-dot animation timers. */
export function generateChevronPath(shape: 'round' | 'square'): string {
  return Array.from({ length: 49 }, (_, y) => {
    const row = y % 24 === 0 ? firstRow : rows[y % 6]
    return [...row].map((bit, x) => {
      if (bit !== '1') return ''
      return shape === 'square'
        ? `M${x + 0.16} ${y + 0.16}h.68v.68h-.68z`
        : `M${x + 0.16} ${y + 0.5}a.34 .34 0 1 0 .68 0a.34 .34 0 1 0-.68 0`
    }).join('')
  }).join('')
}

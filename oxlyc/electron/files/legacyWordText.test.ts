import { expect, it } from 'vitest'
import { CFB } from 'xlsx'
import { extractLegacyWordText } from './legacyWordText'

it('extracts paragraphs and original Chinese punctuation from a binary Word 97 document', async () => {
  const text = '第一场 办公室\r林岚：“到了。”\r'
  // The FIB indexes a single uncompressed UTF-16 text piece in the WordDocument stream.
  const textOffset = 1024
  const word = Buffer.alloc(4096)
  word.writeUInt16LE(0xa5ec, 0)
  word.writeUInt16LE(0xc1, 2)
  word.writeUInt16LE(0x0200, 0x0a) // fWhichTblStm selects 1Table
  word.writeUInt32LE(textOffset, 0x18)
  word.writeUInt32LE(text.length, 0x4c)
  word.writeUInt32LE(21, 0x1a6)
  word.write(text, textOffset, 'utf16le')
  const table = Buffer.alloc(512)
  table[0] = 2 // CLX Pcdt
  table.writeUInt32LE(16, 1)
  table.writeUInt32LE(text.length, 9)
  table.writeUInt32LE(textOffset, 15)
  const file = CFB.utils.cfb_new()
  CFB.utils.cfb_add(file, 'WordDocument', word)
  CFB.utils.cfb_add(file, '1Table', table)
  const bytes = CFB.write(file, { type: 'buffer' })
  expect((await extractLegacyWordText(bytes)).trim()).toBe('第一场 办公室\n林岚：“到了。”')
})

it('reports unreadable legacy Word documents without returning partial binary content', async () => {
  await expect(extractLegacyWordText(Buffer.from('not a Word file'))).rejects.toThrow('无法读取旧版 Word')
})

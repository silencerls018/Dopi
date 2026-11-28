import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import * as XLSX from 'xlsx'
import { SCRIPT_FILE_BYTES, SCRIPT_TEXT_LIMIT } from '../shared/scriptFiles'
import { extractScriptDocumentText } from './scriptDocumentText'

const read = (body: string | Buffer, name: string) => extractScriptDocumentText(Buffer.from(body), name)
function zipped(files: Record<string, string>) {
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, body]) => [name, strToU8(body)]))))
}

describe('local screenplay file reader', () => {
  it('reads ordered Chinese paragraphs and table contents from DOCX and WPS-compatible OOXML', async () => {
    const doc = zipped({
      '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      '_rels/.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>第一场</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>林岚进门。</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>',
    })
    for (const suffix of ['docx', 'wps'])
      expect(await read(doc, '剧本.' + suffix)).toMatch(/第一场\s+林岚进门。/)
  })

  it('keeps only the Final Draft screenplay content and joins inline style runs', async () => {
    const fdx = '<FinalDraft><Content><Paragraph Type="Scene Heading"><Text>内景</Text> <Text>办公室</Text></Paragraph><Paragraph><Text>到</Text><Text Style="Bold">了。</Text></Paragraph></Content><TitlePage><Content><Paragraph>页脚</Paragraph></Content></TitlePage></FinalDraft>'
    expect(await read(fdx, 'script.FDX')).toBe('内景 办公室\n到了。')
  })

  it('reads ODF document bodies and flat text while excluding style declarations', async () => {
    const xml = '<office:document xmlns:office="urn:odf" xmlns:text="urn:text"><office:styles>样式</office:styles><office:body><office:text><text:h>第一场</text:h><text:p>早上<text:s/>八点</text:p></office:text></office:body></office:document>'
    expect(await read(zipped({ 'content.xml': xml }), '剧本.odt')).toBe('第一场\n早上 八点')
    expect(await read(xml, '剧本.fodt')).toBe('第一场\n早上 八点')
  })

  it('reads HTML and RTF saved with .doc or .wps extensions', async () => {
    const html = '<html><head><title>样式</title></head><body><p>第一场</p><script>bad()</script><p>办公室</p></body></html>'
    expect(await read(html, '剧本.doc')).toBe('第一场\n办公室')
    const rtf = "{\\rtf1\\ansi\\ansicpg936{\\fonttbl hidden;}\\uc1\\u26519?\\par \\'d6\\'d0\\'ce\\'c4}"
    expect(await read(rtf, '剧本.wps')).toBe('林\n中文')
  })

  it('respects declared slide order for PPTX and compatible .dps files', async () => {
    const slide = (name: string) => '<p:sld xmlns:p="urn:p" xmlns:a="urn:a"><a:p><a:r><a:t>' + name + '</a:t></a:r></a:p></p:sld>'
    const ppt = zipped({
      'ppt/presentation.xml': '<p:presentation xmlns:p="urn:p" xmlns:r="urn:r"><p:sldIdLst><p:sldId r:id="next"/><p:sldId r:id="first"/></p:sldIdLst></p:presentation>',
      'ppt/_rels/presentation.xml.rels': '<Relationships xmlns="urn:links"><Relationship Id="first" Target="slides/slide1.xml"/><Relationship Id="next" Target="slides/slide2.xml"/></Relationships>',
      'ppt/slides/slide1.xml': slide('后来'),
      'ppt/slides/slide2.xml': slide('先前'),
    })
    for (const ext of ['pptx', 'dps']) expect(await read(ppt, '场次.' + ext)).toBe('先前\n\n后来')
  })

  it.each(['xls', 'xlsx', 'ods'] as const)('reads real %s sheet content and compatible .et workbooks', async type => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['场次', '对白'], ['一', '你好。']]), '剧本')
    const bytes = XLSX.write(wb, { type: 'buffer', bookType: type })
    expect(await read(bytes, '剧本.' + type)).toContain('一,你好。')
    if (type !== 'ods') expect(await read(bytes, '剧本.et')).toContain('一,你好。')
  })

  it('accepts common Chinese text encodings without silently truncating scripts', async () => {
    expect(await read(Buffer.from([0xd6, 0xd0, 0xce, 0xc4]), '剧本.txt')).toBe('中文')
    expect(await read(Buffer.from('\ufeff第二场', 'utf16le'), '剧本.fountain')).toBe('第二场')
    expect(await read('第一场', '剧本.screenplay')).toBe('第一场')
    expect(await read('scene = 1', 'notes.ini')).toBe('scene = 1')
    const long = '对白'.repeat(70_000)
    expect(await read(long, 'script.md')).toBe(long)
  })

  it('extracts dialogue while skipping cue metadata, formatting and subtitle timings', async () => {
    const cues = '00:00:01.000 --> 00:00:02.000\n<v 林岚>到了。</v>'
    expect(await read('WEBVTT\n\nNOTE 说明\n\n' + cues, '剧本.vtt')).toBe('到了。')
    expect(await read('1\n' + cues.replaceAll('.', ','), '剧本.srt')).toBe('到了。')
    expect(await read('[Events]\nFormat: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\nDialogue: 0,0,1,Default,,0,0,0,,{\\i1}Hello, world\\NNext', 'script.ass')).toBe('Hello, world\nNext')
  })

  it('rejects unreadable, empty, oversized and mismatched documents', async () => {
    await expect(read('', 'script.txt')).rejects.toThrow('文件为空')
    await expect(read('   ', 'script.md')).rejects.toThrow('没有可提取')
    await expect(read(Buffer.alloc(SCRIPT_FILE_BYTES + 1), 'script.pdf')).rejects.toThrow('32 MB')
    await expect(read('x'.repeat(SCRIPT_TEXT_LIMIT + 1), 'script.txt')).rejects.toThrow('200 万')
    await expect(read('invalid', 'broken.docx')).rejects.toThrow('Office 文档')
    await expect(read('this file is plain text', 'broken.xls')).rejects.toThrow('无法识别')
    await expect(read('<Wrong/>', 'bad.fdx')).rejects.toThrow('Final Draft')
    for (const ext of ['et', 'dps', 'wps']) await expect(read(Buffer.from([0x00, 0xff, 0xef]), 'bad.' + ext)).rejects.toThrow()
    await expect(read('name', 'script.mp4')).rejects.toThrow('暂不支持')
    await expect(read(zipped({ 'other.xml': '<Other/>' }), 'bad.et')).rejects.toThrow('缺少工作簿')
  })

  it('rejects ODS spreadsheets with formatted or empty cells only', async () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['', ''], ['', '']]), '空白')
    await expect(read(XLSX.write(wb, { type: 'buffer', bookType: 'ods' }), '空白.ods')).rejects.toThrow('没有可提取')
  })
})

import path from 'node:path'
import { SCRIPT_FILE_BYTES, SCRIPT_FILE_EXTENSIONS, SCRIPT_TEXT_LIMIT } from '../shared/scriptFiles'
import { extractDocx, extractXlsx, TEXT_ATTACHMENT_EXTENSIONS } from './extractText'
import { extractPdfText } from './pdfText'
import { extractLegacyWordText } from './legacyWordText'
import { decodeScriptBytes, extractPresentation, readScriptMarkup, readScriptZip } from './scriptMarkup'
import { extractRtfScript } from './scriptRtf'
import { extractEpubScript } from './epubScriptText'

function subtitleText(text: string, ext: string) {
  if (ext === 'ass' || ext === 'ssa') {
    let events = false
    let fields = 10
    const lines: string[] = []
    for (const line of text.split(/\r?\n/)) {
      if (/^\[/.test(line)) events = /^\[Events\]/i.test(line)
      if (events && /^Format:/i.test(line)) fields = line.split(',').length
      if (!events || !/^Dialogue:\s*/i.test(line)) continue
      lines.push(line.replace(/^Dialogue:\s*/i, '').split(',').slice(fields - 1).join(',')
        .replace(/\{\\[^}]*\}/g, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' '))
    }
    return lines.join('\n')
  }
  return text.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/).flatMap(block => {
    const lines = block.split('\n')
    const time = lines.findIndex(line => /^\s*(?:\d{1,}:\d{2}:|\d{2}:)\d{2}[.,]\d{3}\s*-->/.test(line))
    if (time < 0 || /^(?:NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0])) return []
    return lines.slice(time + 1).join('\n').replace(/<\/?(?:i|b|u|font|c|v|ruby|rt|lang)(?:[ .][^>]*|)>/gi, '')
      .replace(/<\d{2}:\d{2}:\d{2}\.\d+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  }).join('\n')
}

async function read(bytes: Buffer, ext: string): Promise<string> {
  const prefix = bytes.subarray(0, 1024)
  const bom = prefix[0] === 0xff && prefix[1] === 0xfe ? 'utf-16le'
    : prefix[0] === 0xfe && prefix[1] === 0xff ? 'utf-16be' : 'utf-8'
  const header = new TextDecoder(bom).decode(prefix)
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b
  const ole = bytes.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'))
  if (ext === 'epub') return extractEpubScript(bytes)
  if (ext === 'pdf') {
    const text = await extractPdfText(bytes)
    if (!text.trim()) throw new Error('PDF 没有可提取的文字。扫描件请先做文字识别（OCR）。')
    return text
  }
  if (ext === 'doc' || ext === 'wps') {
    if (/^\s*\{\\rtf/.test(header)) return extractRtfScript(bytes)
    if (/^\s*(?:<\?xml[^>]*>\s*)?<(?:!doctype\s+html|html|head|body)\b/i.test(header))
      return readScriptMarkup(decodeScriptBytes(bytes), 'html')
    if (ole) return extractLegacyWordText(bytes)
    if (!zip) throw new Error('无法识别此 Word/WPS 文件，请另存为 DOCX。')
    ext = 'docx'
  }
  if (ext === 'dps') {
    if (!zip) throw new Error('此 WPS 演示文件使用旧版或专有格式，请另存为 PPTX。')
    ext = 'pptx'
  }
  if (ext === 'et' || ext === 'xls') {
    if (zip) ext = 'xlsx'
    else {
      const biff = bytes[0] === 9 && [0, 2, 4, 8].includes(bytes[1])
      const sheetXml = /urn:schemas-microsoft-com:office:spreadsheet/.test(header)
      const htmlTable = /^\s*<(?:!doctype\s+html|html|table)\b/i.test(header)
      if (ole || biff || sheetXml || htmlTable) return extractXlsx(bytes, SCRIPT_TEXT_LIMIT)
      throw new Error('无法识别此 Excel/WPS 表格，请另存为 XLSX 或 CSV。')
    }
  }
  if (['docx', 'docm', 'xlsx', 'xlsm', 'xlsb', 'ods', 'odt', 'odp', 'pptx', 'pptm'].includes(ext)) {
    if (!zip) throw new Error('Office 文档无法打开，请检查文件是否加密、损坏或扩展名与内容不符。')
    if (ext === 'odt' || ext === 'odp') {
      const content = readScriptZip(bytes, name => name === 'content.xml')['content.xml']
      if (!content) throw new Error('OpenDocument 文档缺少正文')
      return readScriptMarkup(decodeScriptBytes(content), 'odf')
    }
    if (ext === 'pptx' || ext === 'pptm') return extractPresentation(bytes)
    let workbook = false
    readScriptZip(bytes, name => {
      if (/^xl\/workbook\.(xml|bin)$/i.test(name)) workbook = true
      return false
    })
    if (!workbook && ['xlsx', 'xlsm', 'xlsb'].includes(ext)) throw new Error('表格缺少工作簿数据，请检查文件格式。')
    return ext === 'docx' || ext === 'docm' ? extractDocx(bytes) : extractXlsx(bytes, SCRIPT_TEXT_LIMIT)
  }
  if (ext === 'rtf') return extractRtfScript(bytes)
  if (ext === 'fdx' || ext === 'fodt') return readScriptMarkup(decodeScriptBytes(bytes), ext === 'fdx' ? 'fdx' : 'odf')
  if (['html', 'htm', 'xhtml'].includes(ext)) return readScriptMarkup(decodeScriptBytes(bytes), 'html')
  if (!SCRIPT_FILE_EXTENSIONS.includes(ext) && !TEXT_ATTACHMENT_EXTENSIONS.has(ext))
    throw new Error('暂不支持此文件格式，请将剧本导出为 DOCX、PDF 或文本。')
  const text = decodeScriptBytes(bytes)
  for (let i = 0; i < text.length; i++) {
    const char = text.charCodeAt(i)
    if (char < 9 || (char > 13 && char < 32)) throw new Error('文件包含二进制数据，请检查文件格式。')
  }
  if (ext === 'xml' && /<FinalDraft\b/.test(header)) return readScriptMarkup(text, 'fdx')
  return ['srt', 'vtt', 'ass', 'ssa'].includes(ext) ? subtitleText(text, ext) : text
}

export async function extractScriptDocumentText(bytes: Buffer, fileName: string) {
  if (bytes.length > SCRIPT_FILE_BYTES) throw new Error('剧本文件超过 32 MB，请分卷导入。')
  if (!bytes.length) throw new Error('文件为空，请选择含剧本正文的文件。')
  try {
    const text = await read(bytes, path.extname(fileName).slice(1).toLowerCase())
    if (!text.trim()) throw new Error('文件没有可提取的剧本正文，请检查内容。')
    if (text.length > SCRIPT_TEXT_LIMIT) throw new Error('剧本正文超过 200 万字符，请按集拆分后导入。')
    return text
  } catch (e) {
    if (e instanceof Error && /[\u4e00-\u9fff]/.test(e.message)) throw e
    if (e instanceof Error && /password|encrypted/i.test(e.message)) throw new Error('文档已加密，请先移除打开密码再导入。', { cause: e })
    throw new Error('无法解析剧本，请检查文件是否完整、编码是否正确，或重新另存为 DOCX、PDF 或 UTF-8 文本。', { cause: e })
  }
}

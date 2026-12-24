/** File picker formats backed by local document readers. */
export const SCRIPT_FILE_EXTENSIONS = [
  'txt', 'text', 'md', 'markdown', 'screenplay', 'docx', 'docm', 'doc', 'pdf', 'rtf', 'odt', 'fodt',
  'fdx', 'fountain', 'srt', 'vtt', 'ass', 'ssa', 'html', 'htm', 'xhtml',
  'xlsx', 'xls', 'xlsm', 'xlsb', 'ods', 'csv', 'tsv', 'pptx', 'pptm', 'odp', 'json',
  'wps', 'et', 'dps', 'epub', 'xml', 'yaml', 'yml', 'log',
]
export const SCRIPT_FILE_ACCEPT = SCRIPT_FILE_EXTENSIONS.map(ext => '.' + ext).join(',')
export const SCRIPT_FILE_BYTES = 32 * 1024 * 1024
export const SCRIPT_TEXT_LIMIT = 2_000_000

/** A file drop may carry only the extension, or only the browser's MIME type. */
export function isWebDocument(fileName: string, contentType: string) {
  return /\.(?:html?|xhtml)$/iu.test(fileName) || /^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/iu.test(contentType)
}

export function isSubtitleDocument(fileName: string, contentType: string) {
  return /\.(?:srt|vtt|ass|ssa)$/iu.test(fileName) ||
    /^(?:application\/x-subrip|text\/(?:srt|vtt|x-ssa|x-ass))(?:\s*;|$)/iu.test(contentType)
}

export function isScriptTextDocument(fileName: string, contentType: string) {
  return isSubtitleDocument(fileName, contentType) || /\.(?:txt|text|md|markdown|fountain|screenplay|csv|tsv)$/iu.test(fileName) ||
    /^text\/(?:plain|markdown|csv|tab-separated-values)(?:\s*;|$)/iu.test(contentType)
}

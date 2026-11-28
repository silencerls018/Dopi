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

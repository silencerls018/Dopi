/** Only call with an original filename when creating a title, never with a saved node title. */
export function nodeTitleFromFileName(fileName: string, fallback: string): string {
  return fileName.replace(/\.[^.]+$/, '').trim() || fallback
}

export * from '../../electron/shared/oxlycLocalAssetUrl'

// Query and fragment vary between views of the same file. Keep escaped
// characters in the path intact (e.g. a literal # encoded as %23).
export function localAssetSource(url: string): string {
  return url.split(/[?#]/, 1)[0]
}

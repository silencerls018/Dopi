import { invalidFilenameCharacter, invalidFilenameCharacters } from './textCharacters'

/** Producers in Electron and the renderer must choose the same canvas even for long script headings. */
export function blockingCanvasName(sceneId: string, hash: string) {
  if (
    sceneId.length <= 90 &&
    !invalidFilenameCharacter.test(sceneId) && !/[. ]$|\s{2}/.test(sceneId) &&
    !/^(?:canvas-|\.oxlyc$|assets$|exports$|(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$))/i.test(sceneId)
  )
    return sceneId;
  return (
    "场次 " +
    sceneId
      .replace(invalidFilenameCharacters, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60) +
    " · " +
    hash.slice(0, 8)
  );
}

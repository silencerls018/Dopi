import { invalidFilenameCharacter } from '../../../electron/shared/textCharacters'

// Both manual and assistant-created canvases use their name as the scene directory.
export function validCanvasName(name: string) {
  return !!name.trim() && name.length <= 90 && !invalidFilenameCharacter.test(name) &&
    !/[. ]$|\s{2}/.test(name) &&
    !/^(?:canvas-|\.oxlyc$|assets$|exports$|(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$))/i.test(name)
}

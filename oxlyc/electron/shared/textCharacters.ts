// These ranges operate on UTF-16 code units. Both halves of a surrogate
// pair are above 0x1f, so non-BMP names pass through unchanged.
export const c0Control = /[^\x20-\uFFFF]/

// DEL is invalid in model identifiers but allowed by the filename rules.
export const asciiControl = /[^\x20-\x7e\x80-\uFFFF]/
export const asciiControls = new RegExp(asciiControl, 'g')

export const invalidFilenameCharacter = /[<>:"/\\|?*]|[^\x20-\uFFFF]/
export const invalidFilenameCharacters = new RegExp(invalidFilenameCharacter, 'g')

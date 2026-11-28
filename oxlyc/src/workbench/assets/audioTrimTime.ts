export function audioTrimTime(value: number): string {
  const milliseconds = Number.isFinite(value) ? Math.max(0, Math.round(value * 1000)) : 0
  const seconds = Math.floor(milliseconds / 1000)
  return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}.${(milliseconds % 1000).toString().padStart(3, '0')}`
}

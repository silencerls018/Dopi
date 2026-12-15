export function recordAllClick(previous: number[], now: number): number[] {
  return [...previous.filter(time => now - time <= 2_000), now]
}

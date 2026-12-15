// Per pet, in memory only. Draw all items once before refilling and avoid
// repeating the last item at the boundary of two rounds.
export function createShuffleBag<T>(items: readonly T[], random = Math.random) {
  let bag: T[] = []
  let previous: T | undefined
  return () => {
    if (!bag.length) bag = [...items]
    const choices = bag.length === items.length && bag.length > 1 ? bag.filter(item => item !== previous) : bag
    const next = choices[Math.floor(random() * choices.length)]
    bag.splice(bag.indexOf(next), 1)
    previous = next
    return next
  }
}

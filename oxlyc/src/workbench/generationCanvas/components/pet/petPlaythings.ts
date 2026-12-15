export const playthings = ['ball', 'duck', 'bunny', 'train', 'plane', 'top', 'block', 'yarn'] as const
export type Plaything = typeof playthings[number]

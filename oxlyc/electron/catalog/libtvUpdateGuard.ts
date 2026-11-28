let active = 0;
let updating: Promise<void> | undefined;

export async function enterLibtvCommand(): Promise<() => void> {
  while (updating) await updating;
  active += 1;
  return () => { active -= 1; };
}

/** Only the short binary swap is exclusive; downloading does not interrupt existing work. */
export async function withLibtvUpdateLock<T>(operation: () => Promise<T>): Promise<T> {
  if (active || updating) throw new Error('LibTV 正在执行任务，请等待任务完成后再更新。');
  let release!: () => void;
  updating = new Promise<void>(resolve => { release = resolve; });
  try { return await operation(); }
  finally { updating = undefined; release(); }
}

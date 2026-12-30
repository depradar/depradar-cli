/** Runs `task` on every item, at most `size` at a time. The promises are in the order of the items. */
export function runInPool<Item, Result>(
  items: Item[],
  size: number,
  task: (item: Item) => Promise<Result>,
): Promise<Result>[] {
  const lanes: Promise<unknown>[] = Array.from({ length: size }, () => Promise.resolve());
  return items.map((item, index) => {
    const lane = index % size;
    const result = lanes[lane].then(() => task(item));
    // One that fails doesn't stop the next, and is for the caller to deal with once it gets to it
    lanes[lane] = result.catch(() => {});
    return result;
  });
}

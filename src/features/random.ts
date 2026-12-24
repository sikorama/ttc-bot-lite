/** A random number in [0, 1), as Math.random gives. */
export type Random = () => number;

/** One element of `items` at random (the old bot's randElement). */
export function pickRandom<T>(items: readonly T[], random: Random = Math.random): T | undefined {
  return items[Math.floor(random() * items.length)];
}

/** The lines without the last one sent, unless there is no other. */
export function without(lines: string[], last: string | undefined): string[] {
  const others = lines.filter((text) => text !== last);
  return others.length > 0 ? others : lines;
}

/** A random number in [0, 1), as Math.random gives. */
export type Random = () => number;

/** One element of `items` at random (the old bot's randElement). */
export function pickRandom<T>(items: readonly T[], random: Random = Math.random): T | undefined {
  return items[Math.floor(random() * items.length)];
}

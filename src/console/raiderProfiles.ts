import type { TwitchProfile } from '../core/ports.ts';
import type { RaiderCard } from '../features/raiders.ts';
import type { BotClient } from '../adapters/botClient.ts';

/** gone: the channel no longer exists; failed: it could not be read. */
export type RaiderProfile =
  | { status: 'reading' }
  | { status: 'ready'; profile: TwitchProfile }
  | { status: 'gone' }
  | { status: 'failed'; error: string };

/** Keeps in memory the Twitch profile of each raider that has a card, read once, one at a time. */
export class RaiderProfiles {
  readonly #bot: BotClient;
  readonly #onChange: () => void;
  readonly #profiles = new Map<string, RaiderProfile>();
  #busy = false;

  constructor(bot: BotClient, onChange: () => void) {
    this.#bot = bot;
    this.#onChange = onChange;
  }

  /** Takes the cards of the bot: reads the profiles that are missing, forgets those without a card. */
  update(raiders: RaiderCard[]): void {
    const ids = new Set(raiders.map((r) => r.raiderId));
    for (const id of this.#profiles.keys()) if (!ids.has(id)) this.#profiles.delete(id);
    for (const id of ids) if (!this.#profiles.has(id)) this.#profiles.set(id, { status: 'reading' });
    void this.#work();
  }

  /** Reads a profile again; false when that raider has no card. */
  reread(id: unknown): boolean {
    if (typeof id !== 'string' || !this.#profiles.has(id)) return false;
    this.#profiles.set(id, { status: 'reading' });
    this.#onChange();
    void this.#work();
    return true;
  }

  /** The profile of a raider, once read. */
  get(id: string): TwitchProfile | undefined {
    const entry = this.#profiles.get(id);
    return entry?.status === 'ready' ? entry.profile : undefined;
  }

  /** What the page shows, by raider id. */
  view(): Record<string, RaiderProfile> {
    return Object.fromEntries(this.#profiles);
  }

  async #work(): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    for (let next = this.#next(); next; next = this.#next()) {
      const [id, asked] = next;
      const result = await this.#read(id);
      // Dropped when the card is gone, or the profile was asked again meanwhile.
      if (this.#profiles.get(id) !== asked) continue;
      this.#profiles.set(id, result);
      this.#onChange();
    }
    this.#busy = false;
  }

  #next(): [string, RaiderProfile] | undefined {
    return [...this.#profiles].find(([, p]) => p.status === 'reading');
  }

  async #read(id: string): Promise<RaiderProfile> {
    try {
      const { exists, ...profile } = (await this.#bot.call('get_raider_profile', { raider_id: id })) as TwitchProfile & { exists: boolean };
      return exists ? { status: 'ready', profile } : { status: 'gone' };
    } catch (error) {
      return { status: 'failed', error: (error as Error).message };
    }
  }
}

import type { TwitchProfile, TwitchReader } from '../core/ports.ts';
import type { HelixAnswer, HelixClient } from './helixClient.ts';

/** Less than what the console grants the bot for an answer (8 seconds), so that it is told what failed. */
const TIMEOUT_MS = 6_000;

function dataOf(answer: HelixAnswer): Record<string, unknown>[] {
  const data = (answer.body as { data?: unknown } | null)?.data;
  if (answer.status !== 200 || !Array.isArray(data)) throw new Error(`Helix answered HTTP ${answer.status}`);
  return data as Record<string, unknown>[];
}

/** Reads the Helix answers of Get Users and Get Channel Information; null when there is no such user. Throws on any other answer. */
export function profileFromHelix(users: HelixAnswer, channels: HelixAnswer): TwitchProfile | null {
  const [user] = dataOf(users);
  if (!user) return null;
  const [channel] = dataOf(channels);
  if (!channel) throw new Error('Helix gave no channel');
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return {
    bio: text(user.description),
    category: text(channel.game_name),
    title: text(channel.title),
    tags: Array.isArray(channel.tags) ? channel.tags.map(text) : [],
  };
}

export function helixProfiles(helix: HelixClient): TwitchReader {
  return {
    async profile(id) {
      const [users, channels] = await Promise.all([
        helix.get(`users?id=${encodeURIComponent(id)}`, TIMEOUT_MS),
        helix.get(`channels?broadcaster_id=${encodeURIComponent(id)}`, TIMEOUT_MS),
      ]);
      return profileFromHelix(users, channels);
    },
  };
}

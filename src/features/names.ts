import { ToolError } from '../core/feature.ts';
import { normalizeWords } from './scenarios.ts';

/** Source of a regular expression that finds one of the names, not inside a longer word. */
export function wholeName(names: string[]): string {
  const escaped = names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return `(?<![\\p{L}\\p{N}_])(?:${escaped.join('|')})(?![\\p{L}\\p{N}_])`;
}

function withoutAccents(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '');
}

/** Normalized words without the names, normalized too. */
export function withoutNames(words: string, names: string[]): string {
  for (const name of names) {
    // Names share the space between two of them, hence the loop.
    while (words.includes(name)) words = words.replace(name, ' ');
  }
  return words;
}

/** Where a text names someone. */
export interface NameSearch {
  /** One of the names is there, as a mention or not. */
  named: boolean;
  /** One of the nicknames is there with an @. */
  mentioned: boolean;
  /** Normalized words of the text, without any of the names. */
  words: string;
}

/**
 * Looks for someone's names in a text, as whole words, whatever the case and
 * the accents. A nickname that starts with an @ only counts as a mention.
 */
export function searchNames(text: string, login: string, nicknames: string[]): NameSearch {
  const plainNames = nicknames.filter((name) => !name.startsWith('@')).map(normalizeWords);
  const bareNames = nicknames.map((name) => withoutAccents(name.replace(/^@/, '')));
  const unaccented = withoutAccents(text);
  const unmentioned = nicknames.length ? unaccented.replace(new RegExp(`@${wholeName(bareNames)}`, 'giu'), ' ') : unaccented;
  const mentioned = unmentioned !== unaccented;
  const unmentionedWords = normalizeWords(unmentioned);
  const words = withoutNames(unmentionedWords, [normalizeWords(login), ...plainNames]);
  return { named: mentioned || words !== unmentionedWords, mentioned, words };
}

/** Nicknames given to a tool, for searchNames; a ToolError when one has no letter or digit. */
export function nicknamesArg(nicknames: unknown): string[] {
  if (!Array.isArray(nicknames) || !nicknames.every((n) => typeof n === 'string' && normalizeWords(n).trim() !== '')) {
    throw new ToolError('nicknames must be a list of names.');
  }
  return nicknames.map((n: string) => n.trim());
}

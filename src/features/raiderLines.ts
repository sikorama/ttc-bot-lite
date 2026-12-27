import { chatLineProblem } from './chatLine.ts';

/** True if the line gives the link to the streamer's channel. */
export function hasTwitchVariable(text: string): boolean {
  return /#twitch/i.test(text);
}

/** Maximum length of a raider's line, before its variables are replaced. */
const MAX_LENGTH = 300;

/** Why a line, already trimmed, cannot be saved for a raider; undefined when it can. */
export function raiderLineProblem(text: string): string | undefined {
  if (!hasTwitchVariable(text)) return 'A line must have #twitch, the link to the channel.';
  if (text.length > MAX_LENGTH) return `A line must be at most ${MAX_LENGTH} characters long.`;
  const problem = chatLineProblem(text);
  return problem && `A line ${problem}`;
}

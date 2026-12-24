/** True if the line gives the link to the streamer's channel. */
export function hasLink(text: string): boolean {
  return /#twitch/i.test(text);
}

/** Maximum length of a raider's line, before its variables are replaced. */
const MAX_LENGTH = 300;

/**
 * Why a line, already trimmed, cannot be saved for a raider; undefined when it
 * can. #icon may give nothing, so it does not protect what follows it.
 */
export function raiderLineProblem(text: string): string | undefined {
  if (!hasLink(text)) return 'A line must have #twitch, the link to the channel.';
  if (/[\r\n]/.test(text)) return 'A line must be on a single line.';
  if (text.length > MAX_LENGTH) return `A line must be at most ${MAX_LENGTH} characters long.`;
  if (/^(#icon|\s)*[/.!]/i.test(text)) return 'A line must not start with « / », « . » or « ! ».';
  return undefined;
}

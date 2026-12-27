/**
 * Why a text, already trimmed, cannot be sent as a line of the chat; undefined
 * when it can. The reason has no subject, for the caller to name it. #icon may
 * give nothing, so it does not protect what follows it.
 */
export function chatLineProblem(text: string): string | undefined {
  if (/[\r\n]/.test(text)) return 'must be on a single line.';
  if (/^(#icon|\s)*[/\\.!]/i.test(text)) return 'must not start with « / », « \\ », « . » or « ! ».';
  return undefined;
}

/** True for a text with a link, or what a chat would turn into one. */
export function containsLink(text: string): boolean {
  return /:\/\/|\d+(\.\d+){3}|[\p{L}\p{N}-]\.\p{L}{2,}/u.test(text);
}

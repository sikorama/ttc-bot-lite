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

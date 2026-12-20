/** A chat command: "!From Paris, France" gives { name: 'from', rest: 'Paris, France' }. */
export interface ChatCommand {
  /** Lower case, without '!'. */
  name: string;
  /** What follows the name, trimmed. */
  rest: string;
}

/** The command of a chat message, or undefined when the message is not one. */
export function parseCommand(text: string): ChatCommand | undefined {
  const match = /^!(\S+)\s*(.*)$/s.exec(text.trim());
  return match ? { name: match[1]!.toLowerCase(), rest: match[2]!.trim() } : undefined;
}

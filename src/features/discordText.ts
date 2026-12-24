/** Keeps Discord from reading a name as formatting, "_ann_" as italics. */
export function escapeMarkdown(text: string): string {
  return text.replace(/[\\*_~`|>[\]]/g, '\\$&');
}

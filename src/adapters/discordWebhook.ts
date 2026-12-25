import { PartlySentError, type DiscordSender } from '../core/ports.ts';

/** Maximum length of a webhook message's content. */
export const DISCORD_MAX = 2000;

/** Splits a text into messages Discord accepts, between lines when possible. */
export function splitForDiscord(text: string): string[] {
  const parts: string[] = [];
  let current = '';
  for (const line of text.split('\n')) {
    const candidate = current === '' ? line : `${current}\n${line}`;
    if (candidate.length <= DISCORD_MAX) {
      current = candidate;
      continue;
    }
    if (current !== '') parts.push(current);
    let rest = line;
    while (rest.length > DISCORD_MAX) {
      parts.push(rest.slice(0, DISCORD_MAX));
      rest = rest.slice(DISCORD_MAX);
    }
    current = rest;
  }
  if (current !== '' || parts.length === 0) parts.push(current);
  return parts;
}

/** Posts to a Discord webhook, one request per part, mentions disabled. */
export function discordWebhook(url: string): DiscordSender {
  async function post(content: string, retried = false): Promise<void> {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 429 && !retried) {
      const { retry_after } = (await response.json().catch(() => ({}))) as { retry_after?: number };
      await new Promise((resolve) => setTimeout(resolve, Math.ceil((retry_after ?? 1) * 1000)));
      return post(content, true);
    }
    if (!response.ok) {
      throw new Error(`Discord webhook refused the message (HTTP ${response.status}): ${await response.text()}`);
    }
  }

  return {
    async send(text) {
      const parts = splitForDiscord(text);
      for (const [n, content] of parts.entries()) {
        try {
          await post(content);
        } catch (error) {
          if (n === 0) throw error;
          throw new PartlySentError((error as Error).message, parts.slice(n).join('\n'));
        }
      }
    },
  };
}

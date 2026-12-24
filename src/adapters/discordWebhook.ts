import { PartlySentError, type DiscordFile, type DiscordSender } from '../core/ports.ts';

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

/**
 * The multipart body of a webhook message with files: the JSON payload (caption,
 * mentions disabled, attachments) in payload_json, each file in files[n].
 */
export function webhookFilesBody(files: DiscordFile[], caption?: string): FormData {
  const body = new FormData();
  const payload = {
    ...(caption === undefined ? {} : { content: caption }),
    allowed_mentions: { parse: [] },
    attachments: files.map((file, id) => ({ id, filename: file.name })),
  };
  body.append('payload_json', JSON.stringify(payload));
  files.forEach((file, n) => {
    const type = file.name.endsWith('.png') ? 'image/png' : 'application/octet-stream';
    body.append(`files[${n}]`, new Blob([new Uint8Array(file.data)], { type }), file.name);
  });
  return body;
}

/** Posts to a Discord webhook, one request per part, mentions disabled. */
export function discordWebhook(url: string): DiscordSender {
  /** Text messages get 10 s; messages with files, heavier, get 30 s. */
  async function post(body: () => RequestInit, timeoutMs: number, retried = false): Promise<void> {
    const response = await fetch(url, { method: 'POST', ...body(), signal: AbortSignal.timeout(timeoutMs) });
    if (response.status === 429 && !retried) {
      const { retry_after } = (await response.json().catch(() => ({}))) as { retry_after?: number };
      await new Promise((resolve) => setTimeout(resolve, Math.ceil((retry_after ?? 1) * 1000)));
      return post(body, timeoutMs, true);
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
          await post(
            () => ({
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
            }),
            10_000,
          );
        } catch (error) {
          if (n === 0) throw error;
          throw new PartlySentError((error as Error).message, parts.slice(n).join('\n'));
        }
      }
    },
    async sendFiles(files, caption) {
      await post(() => ({ body: webhookFilesBody(files, caption) }), 30_000);
    },
  };
}

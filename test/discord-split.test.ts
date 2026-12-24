import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discordWebhook, splitForDiscord } from '../src/adapters/discordWebhook.ts';
import { PartlySentError } from '../src/core/ports.ts';

test('a text within the Discord limit is sent as one message', () => {
  assert.deepEqual(splitForDiscord('Stream summary\nThanks all'), ['Stream summary\nThanks all']);
});

test('a long text is split between lines, each part within 2000 characters', () => {
  const line = 'x'.repeat(799);
  const text = [line, line, line, line].join('\n'); // 4 lines of 800 with their newline
  assert.deepEqual(splitForDiscord(text), [`${line}\n${line}`, `${line}\n${line}`]);
});

test('a single line longer than the limit is cut', () => {
  const parts = splitForDiscord('y'.repeat(4500));
  assert.deepEqual(
    parts.map((p) => p.length),
    [2000, 2000, 500],
  );
});

test('a long text refused midway tells what is left to post', async (t) => {
  const posted: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    if (posted.length === 1) return new Response('down', { status: 500 });
    posted.push((JSON.parse(init.body as string) as { content: string }).content);
    return new Response(null, { status: 204 });
  });
  const text = `${'a'.repeat(1500)}\n${'b'.repeat(4500)}`;

  await assert.rejects(discordWebhook('https://discord.test/hook').send(text), (error: unknown) => {
    assert.ok(error instanceof PartlySentError);
    assert.deepEqual([...posted, ...splitForDiscord(error.rest)], splitForDiscord(text));
    return true;
  });
});

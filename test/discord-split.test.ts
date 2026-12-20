import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitForDiscord } from '../src/adapters/discordWebhook.ts';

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

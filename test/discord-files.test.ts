import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webhookFilesBody } from '../src/adapters/discordWebhook.ts';

const world = { name: 'world.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]) };
const europe = { name: 'europe.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 2]) };

test('the multipart body carries the caption with mentions disabled, and one named attachment per file', () => {
  const body = webhookFilesBody([world, europe], 'Hello @everyone');

  assert.deepEqual(JSON.parse(body.get('payload_json') as string), {
    content: 'Hello @everyone',
    allowed_mentions: { parse: [] },
    attachments: [
      { id: 0, filename: 'world.png' },
      { id: 1, filename: 'europe.png' },
    ],
  });
});

test('each file is sent as files[n], named, as a PNG, with its bytes', async () => {
  const body = webhookFilesBody([world, europe]);

  const files = [body.get('files[0]'), body.get('files[1]')] as File[];
  assert.deepEqual(
    files.map((f) => [f.name, f.type]),
    [
      ['world.png', 'image/png'],
      ['europe.png', 'image/png'],
    ],
  );
  assert.deepEqual(Buffer.from(await files[1]!.arrayBuffer()), europe.data);
});

test('without a caption, the payload has no content', () => {
  const body = webhookFilesBody([world]);

  assert.equal('content' in JSON.parse(body.get('payload_json') as string), false);
});

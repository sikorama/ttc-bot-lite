import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toolContent } from '../../src/adapters/mcpServer.ts';
import { ToolResultWithImages } from '../../src/core/feature.ts';

test('a tool result without images is sent as one JSON text block, as before', () => {
  assert.deepEqual(toolContent({ rows: [{ n: 1 }] }), [
    { type: 'text', text: '{\n  "rows": [\n    {\n      "n": 1\n    }\n  ]\n}' },
  ]);
  assert.deepEqual(toolContent(undefined), [{ type: 'text', text: 'null' }]);
  assert.deepEqual(toolContent(['a']), [{ type: 'text', text: '[\n  "a"\n]' }]);
});

test('a plain result with an images field is sent as JSON, images included: only a result with images is sent as images', () => {
  const result = { images: [{ name: 'a.png', mimeType: 'image/png', data: 'x' }] };

  assert.deepEqual(toolContent(result), [{ type: 'text', text: JSON.stringify(result, null, 2) }]);
});

test("a tool result's images are sent as base64 image blocks after the JSON text block of the rest of the result", () => {
  const result = new ToolResultWithImages({ views: [{ view: 'world' }] }, [
    { name: 'world.png', mimeType: 'image/png', data: Buffer.from('png one') },
    { name: 'europe.png', mimeType: 'image/png', data: Buffer.from('png two') },
  ]);

  assert.deepEqual(toolContent(result), [
    { type: 'text', text: '{\n  "views": [\n    {\n      "view": "world"\n    }\n  ]\n}' },
    { type: 'image', mimeType: 'image/png', data: 'cG5nIG9uZQ==' },
    { type: 'image', mimeType: 'image/png', data: 'cG5nIHR3bw==' },
  ]);
});

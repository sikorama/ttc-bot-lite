import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toolContent } from '../../src/adapters/mcpServer.ts';

test('a tool result is sent as one JSON text block', () => {
  assert.deepEqual(toolContent({ rows: [{ n: 1 }] }), [
    { type: 'text', text: '{\n  "rows": [\n    {\n      "n": 1\n    }\n  ]\n}' },
  ]);
  assert.deepEqual(toolContent(undefined), [{ type: 'text', text: 'null' }]);
  assert.deepEqual(toolContent(['a']), [{ type: 'text', text: '[\n  "a"\n]' }]);
});

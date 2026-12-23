import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bearerMatches } from '../../src/adapters/mcpServer.ts';

const token = 'k'.repeat(40);

test('the exact bearer token is accepted', () => {
  assert.equal(bearerMatches(`Bearer ${token}`, token), true);
});

test('a request without a valid bearer token is refused', () => {
  for (const header of [
    undefined,
    '',
    token,
    `Basic ${token}`,
    `Bearer ${token}x`,
    `Bearer ${token.slice(1)}`,
    `Bearer ${'j'.repeat(40)}`,
    'Bearer ',
  ]) {
    assert.equal(bearerMatches(header, token), false, `accepted: ${header}`);
  }
});

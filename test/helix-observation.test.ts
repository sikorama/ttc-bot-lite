import { test } from 'node:test';
import assert from 'node:assert/strict';
import { observationFromStreams } from '../src/adapters/helixPoller.ts';

const at = Date.parse('2026-01-05T20:00:00Z');

test('a stream in the Get Streams data means the channel is online', () => {
  assert.deepEqual(
    observationFromStreams(200, { data: [{ id: '1', type: 'live', user_login: 'thetangerineclub' }] }, at),
    { type: 'streamObservation', online: true, at },
  );
});

test('empty Get Streams data means the channel is offline', () => {
  assert.deepEqual(observationFromStreams(200, { data: [], pagination: {} }, at), {
    type: 'streamObservation',
    online: false,
    at,
  });
});

test('an error or an unexpected body gives no observation, rather than a false offline', () => {
  assert.equal(observationFromStreams(500, { error: 'Internal Server Error' }, at), null);
  assert.equal(observationFromStreams(429, { message: 'Too Many Requests' }, at), null);
  assert.equal(observationFromStreams(200, { message: 'oops' }, at), null);
  assert.equal(observationFromStreams(200, null, at), null);
});

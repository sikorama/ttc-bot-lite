import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { BotRefusal, type BotClient } from '../src/console/botClient.ts';
import { startConsole } from '../src/console/server.ts';

const STATE = { now: '2026-12-23T20:00:00.000Z', live: true, scenario: 'comeback', pending: [], history: [] };

/** A bot that records the tools called; `answer` decides what each call gives. */
class FakeBot implements BotClient {
  readonly calls: { name: string; args: Record<string, unknown> }[] = [];
  answer: (name: string) => unknown = (name) => (name === 'sync_console' ? STATE : { ok: true });
  async call(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
    this.calls.push({ name, args });
    return this.answer(name);
  }
  count(name: string): number {
    return this.calls.filter((c) => c.name === name).length;
  }
}

async function openConsole(t: TestContext, bot = new FakeBot()) {
  const server = await startConsole({ bot, port: 0, syncEveryMs: 20, log: () => {} });
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  return { bot, port, url: `http://127.0.0.1:${port}` };
}

/** Raw request, to choose the Host header, which fetch forbids. */
function request(port: number, options: http.RequestOptions, body?: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, ...options }, (res) => {
      let text = '';
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => resolve({ status: res.statusCode!, body: text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

function post(url: string, path: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${url}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

/** Opens the page's event stream; next() gives the events one by one. */
async function openPage(url: string) {
  const abort = new AbortController();
  const response = await fetch(`${url}/api/events`, { signal: abort.signal });
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  return {
    close: () => abort.abort(),
    async next(): Promise<{ connected: boolean; error?: string; state?: typeof STATE }> {
      for (;;) {
        const end = buffer.indexOf('\n\n');
        if (end >= 0) {
          const event = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (event.startsWith('data: ')) return JSON.parse(event.slice(6));
          continue;
        }
        const { value, done } = await reader.read();
        if (done) throw new Error('stream ended');
        buffer += value;
      }
    },
  };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('the console synchronizes with the bot while a page is open, and only then', async (t) => {
  const { bot, url } = await openConsole(t);
  await wait(60);
  assert.equal(bot.count('sync_console'), 0);

  const page = await openPage(url);
  assert.deepEqual(await page.next(), { connected: true, state: STATE });
  await page.next();
  assert.ok(bot.count('sync_console') >= 2);

  page.close();
  await wait(40);
  const after = bot.count('sync_console');
  await wait(80);
  assert.equal(bot.count('sync_console'), after);
});

test('the page is told when the bot does not answer, then when it is back', async (t) => {
  const { bot, url } = await openConsole(t);
  bot.answer = () => {
    throw new Error('fetch failed');
  };
  const page = await openPage(url);
  assert.equal((await page.next()).connected, false);

  bot.answer = () => STATE;
  let event = await page.next();
  while (!event.connected) event = await page.next();
  assert.deepEqual(event.state, STATE);
  page.close();
});

test('the owner replies, keeps the reply in a theme, ignores and marks for review', async (t) => {
  const { bot, url } = await openConsole(t);

  assert.equal((await post(url, '/api/reply', { id: 1, text: 'Lima!' })).status, 200);
  assert.equal((await post(url, '/api/reply', { id: 2, text: 'Lima!', keepInThemeId: 7 })).status, 200);
  assert.equal((await post(url, '/api/ignore', { id: 3 })).status, 200);
  assert.equal((await post(url, '/api/review', { id: 4, toReview: true })).status, 200);

  assert.deepEqual(bot.calls, [
    { name: 'reply_to_interpellation', args: { id: 1, text: 'Lima!' } },
    { name: 'reply_to_interpellation', args: { id: 2, text: 'Lima!', keep_in_theme_id: 7 } },
    { name: 'ignore_interpellation', args: { id: 3 } },
    { name: 'review_interpellation', args: { id: 4, to_review: true } },
  ]);
});

test('a refusal of the bot is given with its reason; a bot out of reach is told apart', async (t) => {
  const { bot, url } = await openConsole(t);
  bot.answer = () => {
    throw new BotRefusal('The reply must not contain a link.');
  };
  const refused = await post(url, '/api/reply', { id: 1, text: 'x.com' });
  assert.equal(refused.status, 422);
  assert.deepEqual(await refused.json(), { error: 'The reply must not contain a link.' });

  bot.answer = () => {
    throw new Error('fetch failed');
  };
  assert.equal((await post(url, '/api/reply', { id: 1, text: 'hi' })).status, 502);
});

test('a request from another site, or through another host name, is refused and reaches no tool', async (t) => {
  const { bot, port, url } = await openConsole(t);
  const body = JSON.stringify({ id: 1, text: 'x' });
  const json = { 'Content-Type': 'application/json' };

  assert.equal((await post(url, '/api/reply', { id: 1, text: 'x' }, { Origin: 'https://evil.example' })).status, 403);
  const rebound = { ...json, Host: 'evil.example' };
  assert.equal((await request(port, { method: 'POST', path: '/api/reply', headers: rebound }, body)).status, 403);
  assert.equal((await request(port, { path: '/api/events', headers: { Host: 'evil.example' } })).status, 403);
  // A form of another site can post text/plain without asking.
  const plain = { 'Content-Type': 'text/plain' };
  assert.equal((await request(port, { method: 'POST', path: '/api/reply', headers: plain }, body)).status, 415);
  assert.equal((await post(url, '/api/reply', { id: 1, text: 'x' }, { Origin: url })).status, 200);
  assert.equal(bot.calls.length, 1);
});

test('the page and its script are served with a policy that only allows its own script', async (t) => {
  const { url } = await openConsole(t);
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type')!, /text\/html/);
  assert.match(page.headers.get('content-security-policy')!, /default-src 'none'.*script-src 'self'/);
  assert.match(await page.text(), /<script src="\/app\.js"/);
  assert.match((await fetch(`${url}/app.js`)).headers.get('content-type')!, /javascript/);
  assert.equal((await fetch(`${url}/.env`)).status, 404);
});

test('a malformed request is refused', async (t) => {
  const { bot, port, url } = await openConsole(t);
  const headers = { 'Content-Type': 'application/json' };
  assert.equal((await request(port, { method: 'POST', path: '/api/reply', headers }, '{')).status, 400);
  assert.equal((await request(port, { method: 'POST', path: '/api/reply', headers }, 'null')).status, 400);
  assert.equal((await post(url, '/api/nope', {})).status, 404);
  assert.equal(bot.calls.length, 0);
});

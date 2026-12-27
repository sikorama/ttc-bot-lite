import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { BotRefusal, mcpBotClient, type BotClient } from '../src/adapters/botClient.ts';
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

async function openConsole<B extends BotClient = FakeBot>(t: TestContext, bot: B = new FakeBot() as unknown as B) {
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
    async next(): Promise<{ connected: boolean; reason?: string; state?: typeof STATE }> {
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
  assert.deepEqual(await page.next(), { connected: true, state: STATE, raiderProfiles: {} });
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

/** An MCP server of which only the HTTP answer matters. */
async function fakeMcp(t: TestContext, handler: http.RequestListener): Promise<BotClient> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const { port } = server.address() as AddressInfo;
  return mcpBotClient({ url: `http://127.0.0.1:${port}/mcp`, token: 'x', timeoutMs: 50 });
}

test('the page is told why the bot does not answer: token, version or tunnel', async (t) => {
  const outdated = new FakeBot();
  outdated.answer = () => {
    throw new BotRefusal('Unknown tool: sync_console');
  };
  const cases: [string, BotClient][] = [
    ['token', await fakeMcp(t, (_req, res) => res.writeHead(401).end())],
    ['unreachable', await fakeMcp(t, (_req, res) => res.writeHead(500).end())],
    ['refused', outdated],
  ];
  for (const [reason, bot] of cases) {
    const page = await openPage((await openConsole(t, bot)).url);
    const event = await page.next();
    assert.deepEqual([event.connected, event.reason], [false, reason]);
    page.close();
  }
});

test('a tunnel that hangs at any step of the connection does not freeze the console', async (t) => {
  const bot = await fakeMcp(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const message = JSON.parse(body) as { id?: number; method: string };
    if (message.method !== 'initialize') return; // hangs right after the first exchange
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: message.id,
        result: { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'x', version: '1' } },
      }),
    );
  });
  const page = await openPage((await openConsole(t, bot)).url);
  assert.equal((await page.next()).connected, false);
  assert.equal((await page.next()).connected, false);
  page.close();
});

test('an action during a synchronization is followed by a fresh one, without waiting for the next', async (t) => {
  const bot = new FakeBot();
  const releases: (() => void)[] = [];
  bot.answer = (name) =>
    name === 'sync_console' ? new Promise((resolve) => releases.push(() => resolve(STATE))) : { ok: true };
  const server = await startConsole({ bot, port: 0, syncEveryMs: 60_000, log: () => {} });
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const page = await openPage(url);
  await wait(20);

  await post(url, '/api/ignore', { id: 1 });
  releases[0]!();
  await page.next();
  await wait(20);

  assert.equal(bot.count('sync_console'), 2);
  releases[1]!();
  page.close();
});

test('another site cannot keep the console open with a plain request', async (t) => {
  const { bot, port } = await openConsole(t);
  const headers = { 'Sec-Fetch-Site': 'cross-site' };
  assert.equal((await request(port, { path: '/api/events', headers })).status, 403);
  assert.equal((await request(port, { path: '/', headers })).status, 200, 'following a link to the page is fine');
  assert.equal(bot.calls.length, 0);
});

test("the owner's names are saved by the bot, whose refusal is given to the page, and not for another site", async (t) => {
  const { bot, url } = await openConsole(t);
  const names = { login: 'steph_s', nicknames: ['boss', '@chief'] };

  assert.equal((await post(url, '/api/owner', names, { Origin: 'https://evil.example' })).status, 403);
  assert.equal(bot.calls.length, 0);
  assert.equal((await post(url, '/api/owner', names)).status, 200);
  assert.deepEqual(bot.calls, [{ name: 'set_owner_names', args: names }]);

  bot.answer = () => {
    throw new BotRefusal('nicknames must be a list of names.');
  };
  const refused = await post(url, '/api/owner', { login: 'steph_s', nicknames: [''] });
  assert.equal(refused.status, 422);
  assert.deepEqual(await refused.json(), { error: 'nicknames must be a list of names.' });
});

test('every script of the page is served', async (t) => {
  const { url } = await openConsole(t);
  for (const name of ['alerts.js', 'page.js', 'soundPanel.js', 'sounds.js']) {
    const script = await fetch(`${url}/${name}`);
    assert.equal(script.status, 200, name);
    assert.match(script.headers.get('content-type')!, /javascript/);
  }
});

test('the owner sets the weights of the fillings; another site cannot', async (t) => {
  const { bot, url } = await openConsole(t);

  assert.equal((await post(url, '/api/food-weights', { weights: { cheese: 6 } })).status, 200);
  assert.equal((await post(url, '/api/food-weights', { weights: { cheese: 0 } }, { Origin: 'https://example.com' })).status, 403);
  assert.deepEqual(bot.calls, [{ name: 'set_food_weights', args: { weights: { cheese: 6 } } }]);

  bot.answer = () => {
    throw new BotRefusal('At least one filling must have a weight above 0, for #food.');
  };
  const refused = await post(url, '/api/food-weights', { weights: { cheese: 0 } });
  assert.equal(refused.status, 422);
  assert.match(((await refused.json()) as { error: string }).error, /At least one/);
});

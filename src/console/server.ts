import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { BotRefusal, BotTokenError, type BotClient } from '../adapters/botClient.ts';
import type { BotState } from './prompt.ts';
import { RaiderProfiles } from './raiderProfiles.ts';
import { Proposer, type ProposalSource } from './proposals.ts';

/** Only loopback: the console is for the owner, on their own machine. */
export const CONSOLE_HOST = '127.0.0.1';

const SYNC_EVERY_MS = 3_000;
const MAX_BODY_BYTES = 10_000;

export interface ConsoleOptions {
  bot: BotClient;
  port: number;
  syncEveryMs?: number;
  /** Where proposals come from; none are made without it. */
  proposals?: ProposalSource;
  log(message: string): void;
}

/** What the page receives: the state given by the bot, or why there is none. */
type ConsoleEvent = { connected: true; state: unknown } | { connected: false; reason: Failure; error: string };

/** token: MCP_TOKEN is not the bot's; refused: the bot does not know the console (older version); unreachable: tunnel or bot down. */
type Failure = 'token' | 'refused' | 'unreachable';

function failureOf(error: unknown): Failure {
  if (error instanceof BotTokenError) return 'token';
  return error instanceof BotRefusal ? 'refused' : 'unreachable';
}

class RequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function pageFile(name: string): Buffer {
  return readFileSync(new URL(`./page/${name}`, import.meta.url));
}

const SCRIPT_TYPE = 'text/javascript; charset=utf-8';

const PAGE_FILES: Record<string, { type: string; body: Buffer }> = {
  '/': { type: 'text/html; charset=utf-8', body: pageFile('index.html') },
  '/app.js': { type: SCRIPT_TYPE, body: pageFile('app.js') },
  '/alerts.js': { type: SCRIPT_TYPE, body: pageFile('alerts.js') },
  '/foodPanel.js': { type: SCRIPT_TYPE, body: pageFile('foodPanel.js') },
  '/page.js': { type: SCRIPT_TYPE, body: pageFile('page.js') },
  '/soundPanel.js': { type: SCRIPT_TYPE, body: pageFile('soundPanel.js') },
  '/sounds.js': { type: SCRIPT_TYPE, body: pageFile('sounds.js') },
  '/style.css': { type: 'text/css; charset=utf-8', body: pageFile('style.css') },
};

const PAGE_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

/** Page actions: path → the tool they call. The bot checks the values. */
const ACTIONS: Record<string, (body: Record<string, unknown>) => { tool: string; args: Record<string, unknown> }> = {
  '/api/reply': ({ id, text, keepInThemeId }) => ({
    tool: 'reply_to_interpellation',
    args: { id, text, ...(keepInThemeId === undefined ? {} : { keep_in_theme_id: keepInThemeId }) },
  }),
  '/api/ignore': ({ id }) => ({ tool: 'ignore_interpellation', args: { id } }),
  '/api/review': ({ id, toReview }) => ({ tool: 'review_interpellation', args: { id, to_review: toReview } }),
  '/api/raider/save': ({ raiderId, lines }) => ({ tool: 'save_raider_lines', args: { raider_id: raiderId, lines } }),
  '/api/raider/ignore': ({ raiderId }) => ({ tool: 'ignore_raider', args: { raider_id: raiderId } }),
  '/api/owner': ({ login, nicknames }) => ({ tool: 'set_owner_names', args: { login, nicknames } }),
  '/api/food-weights': ({ weights }) => ({ tool: 'set_food_weights', args: { weights } }),
};

/**
 * Refuses what does not come from the console's own page: another site open
 * in the same browser (Origin) or a name that resolves to this machine (Host).
 */
function checkSource(req: http.IncomingMessage, port: number): void {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  const { host, origin } = req.headers;
  if (!host || !hosts.includes(host) || (origin !== undefined && origin !== `http://${host}`)) {
    throw new RequestError(403, 'Forbidden');
  }
  // An image or a script of another site sends no Origin; browsers say so here.
  const site = req.headers['sec-fetch-site'];
  if (req.url?.startsWith('/api/') && site !== undefined && site !== 'same-origin') throw new RequestError(403, 'Forbidden');
}

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new RequestError(415, 'JSON expected');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new RequestError(413, 'Request too large');
    chunks.push(chunk);
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestError(400, 'Invalid JSON');
  }
  if (typeof body !== 'object' || body === null) throw new RequestError(400, 'JSON object expected');
  return body as Record<string, unknown>;
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(body));
}

/**
 * The console: serves the page, relays its actions to the bot, and keeps the
 * bot informed that the console is open for as long as a page listens to
 * /api/events. The page itself keeps no timer for that: browsers slow down
 * the timers of background tabs.
 */
export function startConsole(options: ConsoleOptions): Promise<http.Server> {
  const { bot, log, syncEveryMs = SYNC_EVERY_MS } = options;
  const pages = new Set<http.ServerResponse>();
  let timer: NodeJS.Timeout | undefined;
  let syncing = false;
  let syncAgain = false;
  let last: ConsoleEvent | undefined;
  const profiles = new RaiderProfiles(bot, () => {
    proposer?.profilesChanged();
    publish();
  });
  const proposer = options.proposals && new Proposer({ ...options.proposals, profiles, log, onChange: publish });

  /** Tells every page what is known now. */
  function publish(): void {
    if (!last) return;
    const event = JSON.stringify({ ...last, ...proposer?.view(), raiderProfiles: profiles.view() });
    for (const page of pages) page.write(`data: ${event}\n\n`);
  }

  async function readState(): Promise<ConsoleEvent> {
    try {
      return { connected: true, state: await bot.call('sync_console') };
    } catch (error) {
      return { connected: false, reason: failureOf(error), error: (error as Error).message };
    }
  }

  /** Synchronizes, tells every page, and plans the next time while there are pages. Asked during a synchronization, starts another after it. */
  async function sync(): Promise<void> {
    if (syncing) {
      syncAgain = true;
      return;
    }
    syncing = true;
    syncAgain = false;
    clearTimeout(timer);
    const event = await readState();
    syncing = false;
    if (event.connected !== last?.connected) log(event.connected ? 'Bot: connected' : `Bot: out of reach (${event.error})`);
    last = event;
    if (event.connected) {
      const state = event.state as BotState;
      profiles.update(state.raiders ?? []);
      proposer?.update(state);
    }
    publish();
    if (pages.size > 0) timer = setTimeout(() => void sync(), syncAgain ? 0 : syncEveryMs);
  }

  function openEvents(res: http.ServerResponse): void {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    res.flushHeaders();
    pages.add(res);
    res.on('close', () => {
      pages.delete(res);
      if (pages.size === 0) clearTimeout(timer);
    });
    void sync();
  }

  async function act(path: string, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (proposer && path === '/api/propose') {
      if (!proposer.retry((await readJson(req)).id)) throw new RequestError(422, 'This interpellation is not waiting.');
      return sendJson(res, 200, {});
    }
    if (path === '/api/raider/propose') {
      if (!profiles.reread((await readJson(req)).raiderId)) throw new RequestError(422, 'This raider has no card.');
      return sendJson(res, 200, {});
    }
    if (proposer && path === '/api/model') {
      if (!proposer.chooseModel((await readJson(req)).model)) throw new RequestError(422, 'Unknown model.');
      return sendJson(res, 200, {});
    }
    const action = Object.hasOwn(ACTIONS, path) ? ACTIONS[path] : undefined;
    if (!action) throw new RequestError(404, 'Not found');
    const { tool, args } = action(await readJson(req));
    try {
      sendJson(res, 200, await bot.call(tool, args));
    } catch (error) {
      if (error instanceof BotRefusal) throw new RequestError(422, error.message);
      throw new RequestError(502, `Bot out of reach: ${(error as Error).message}`);
    }
    if (pages.size > 0) void sync();
  }

  const server = http.createServer(async (req, res) => {
    try {
      checkSource(req, (server.address() as AddressInfo).port);
      const path = new URL(req.url ?? '/', 'http://localhost').pathname;
      if (req.method === 'POST') await act(path, req, res);
      else if (req.method !== 'GET') throw new RequestError(405, 'Method not allowed');
      else if (path === '/api/events') openEvents(res);
      else if (Object.hasOwn(PAGE_FILES, path)) {
        const file = PAGE_FILES[path]!;
        res.writeHead(200, { 'Content-Type': file.type, ...PAGE_HEADERS }).end(file.body);
      } else throw new RequestError(404, 'Not found');
    } catch (error) {
      if (!(error instanceof RequestError)) log(`Request failed: ${(error as Error).stack}`);
      const status = error instanceof RequestError ? error.status : 500;
      if (!res.headersSent) sendJson(res, status, { error: status === 500 ? 'Internal error' : (error as Error).message });
    }
  });
  server.on('close', () => clearTimeout(timer));

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, CONSOLE_HOST, () => {
      server.off('error', reject);
      resolve(server);
    });
  });
}

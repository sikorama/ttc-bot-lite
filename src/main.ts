/**
 * Entry point: reads the configuration, opens the database, starts the core,
 * then plugs in the adapters (chat, Helix poller, MCP server, Discord).
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { ConfigError, loadConfig } from './config.ts';
import { startCore } from './core/core.ts';
import type { InputEvent } from './core/events.ts';
import { systemClock } from './core/ports.ts';
import { discordWebhook } from './adapters/discordWebhook.ts';
import { helixClient } from './adapters/helixClient.ts';
import { startHelixPoller } from './adapters/helixPoller.ts';
import { helixProfiles } from './adapters/helixProfiles.ts';
import { MCP_HOST, MCP_PATH, startMcpServer } from './adapters/mcpServer.ts';
import { createTmiChat } from './adapters/tmiChat.ts';
import { youtubeReplays } from './adapters/youtubeReplays.ts';

function log(message: string): void {
  console.log(`${new Date().toISOString()} ${message}`);
}

let config;
try {
  config = loadConfig(process.env);
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  console.error(`ttc-bot: ${error.message}. See README.md, section « Lancer le bot ».`);
  process.exit(1);
}

mkdirSync(dirname(config.databasePath), { recursive: true });
const db = new Database(config.databasePath);
db.pragma('journal_mode = WAL');
// The SQL tool's connection, read-only at the SQLite level. The file exists
// now; the schema the core migrates below is seen through it.
const readOnlyDb = new Database(config.databasePath, { readonly: true, fileMustExist: true });

const tmiChat = createTmiChat({ ...config, log });
const helix = helixClient(config);
const core = await startCore({
  clock: systemClock,
  chat: tmiChat.chat,
  discord: discordWebhook(config.discordWebhookUrl),
  youtube: youtubeReplays({ channelId: config.youtubeChannel, log }),
  twitch: helixProfiles(helix),
  log,
  db,
  readOnlyDb,
  botLogin: config.botLogin,
});

// Events go to the core one at a time, in arrival order.
let queue = Promise.resolve();
function handle(event: InputEvent): void {
  queue = queue
    .then(() => core.handle(event))
    .catch((error: unknown) => log(`Core: ${event.type} failed: ${(error as Error).stack}`));
}

const mcp = await startMcpServer({ core, token: config.mcpToken, port: config.mcpPort, log });
log(`MCP: listening on http://${MCP_HOST}:${config.mcpPort}${MCP_PATH}`);

tmiChat.listen(handle);
await tmiChat.connect();

const poller = startHelixPoller({
  helix,
  channel: config.channel,
  clock: systemClock,
  onObservation: async (observation) => handle(observation),
  log,
});

async function shutdown(signal: string): Promise<void> {
  log(`Stopping (${signal})`);
  poller.stop();
  mcp.close();
  await tmiChat.disconnect();
  await queue;
  readOnlyDb.close();
  db.close();
  process.exit(0);
}
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));

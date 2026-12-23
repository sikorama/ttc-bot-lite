/** Entry point of the console: npm run console, on the owner's machine, with the SSH tunnel open. */
import { fileURLToPath } from 'node:url';
import { MCP_HOST, MCP_PATH } from '../adapters/mcpServer.ts';
import { mcpBotClient } from './botClient.ts';
import { claudeCode } from './claude.ts';
import { CONSOLE_HOST, startConsole } from './server.ts';

function log(message: string): void {
  console.log(`${new Date().toISOString()} ${message}`);
}

function port(name: string, byDefault: number): number {
  const value = Number(process.env[name]?.trim() || byDefault);
  if (Number.isInteger(value) && value >= 1 && value <= 65535) return value;
  console.error(`console: ${name} must be a port number (1-65535).`);
  process.exit(1);
}

const token = process.env.MCP_TOKEN?.trim();
if (!token) {
  console.error('console: missing environment variable MCP_TOKEN. See README.md, section « Console ».');
  process.exit(1);
}

const consolePort = port('CONSOLE_PORT', 8788);
const server = await startConsole({
  bot: mcpBotClient({ url: `http://${MCP_HOST}:${port('MCP_PORT', 8787)}${MCP_PATH}`, token }),
  port: consolePort,
  proposals: {
    generate: claudeCode,
    contextDir: fileURLToPath(new URL('../../console/contexte', import.meta.url)),
  },
  log,
});
log(`Console: http://${CONSOLE_HOST}:${consolePort}`);

function stop(): void {
  server.close();
  server.closeAllConnections();
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

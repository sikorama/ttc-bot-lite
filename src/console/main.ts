/** Entry point of the console: npm run console, on the owner's machine, with the SSH tunnel open. */
import { fileURLToPath } from 'node:url';
import { botAccessFromEnv, mcpBotClient, portFromEnv } from '../adapters/botClient.ts';
import { claudeCode } from './claude.ts';
import { CONSOLE_HOST, startConsole } from './server.ts';

function log(message: string): void {
  console.log(`${new Date().toISOString()} ${message}`);
}

/** The settings of the console; a missing or wrong one ends it with its reason. */
function settings() {
  try {
    return { access: botAccessFromEnv(), consolePort: portFromEnv('CONSOLE_PORT', 8788) };
  } catch (error) {
    console.error(`console: ${(error as Error).message}`);
    process.exit(1);
  }
}

const { access, consolePort } = settings();
const server = await startConsole({
  bot: mcpBotClient(access),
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

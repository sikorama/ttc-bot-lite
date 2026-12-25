import { MCP_HOST, MCP_PATH } from './mcpServer.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

/** The bot understood the call and refused it; the message says why. */
export class BotRefusal extends Error {}

/** The bot does not accept the token. */
export class BotTokenError extends Error {}

/** No answer in time; the bot may still be working on the call. */
export class BotTimeoutError extends Error {}

/** The bot, as a program of the owner's machine sees it: tools called by name. Any other error than those above means it is out of reach. */
export interface BotClient {
  call(name: string, args?: Record<string, unknown>): Promise<unknown>;
}

const CALL_TIMEOUT_MS = 8_000;

/** A port number read from the environment; throws when it is not one. */
export function portFromEnv(name: string, byDefault: number): number {
  const value = Number(process.env[name]?.trim() || byDefault);
  if (Number.isInteger(value) && value >= 1 && value <= 65535) return value;
  throw new Error(`${name} must be a port number (1-65535).`);
}

/** Where the bot is and the token to reach it, from MCP_PORT and MCP_TOKEN; throws when one is missing or wrong. */
export function botAccessFromEnv(): { url: string; token: string } {
  const token = process.env.MCP_TOKEN?.trim();
  if (!token) throw new Error('missing environment variable MCP_TOKEN. See README.md, section « Console ».');
  return { url: `http://${MCP_HOST}:${portFromEnv('MCP_PORT', 8787)}${MCP_PATH}`, token };
}

/** The bot through its MCP server, usually behind the SSH tunnel. Connects at the first call, and again after a failure. */
export function mcpBotClient(options: { url: string; token: string; name?: string; timeoutMs?: number }): BotClient {
  const { name: clientName = 'ttc-bot-console', timeoutMs = CALL_TIMEOUT_MS } = options;
  let connecting: Promise<Client> | undefined;

  async function connect(): Promise<Client> {
    const client = new Client({ name: clientName, version: '0.1.0' });
    const transport = new StreamableHTTPClientTransport(new URL(options.url), {
      requestInit: { headers: { Authorization: `Bearer ${options.token}` } },
    });
    await client.connect(transport);
    return client;
  }

  /** The SDK's own timeouts leave out the last step of the connection, hence one over the whole exchange. */
  function withTimeout<T>(exchange: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new BotTimeoutError(`no answer within ${timeoutMs} ms`)), timeoutMs);
    });
    return Promise.race([exchange, timeout]).finally(() => clearTimeout(timer));
  }

  return {
    async call(name, args = {}) {
      let result;
      try {
        connecting ??= connect();
        const connected = connecting;
        result = await withTimeout(connected.then((client) => client.callTool({ name, arguments: args })));
      } catch (error) {
        connecting = undefined;
        if (error instanceof StreamableHTTPError && error.code === 401) throw new BotTokenError('MCP token refused');
        throw error;
      }
      const [content] = result.content as { type: string; text?: string }[];
      const text = content?.text ?? '';
      if (result.isError) throw new BotRefusal(text);
      return JSON.parse(text) as unknown;
    },
  };
}

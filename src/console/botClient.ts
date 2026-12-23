import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

/** The bot understood the call and refused it; the message says why. */
export class BotRefusal extends Error {}

/** The bot does not accept the console's token. */
export class BotTokenError extends Error {}

/** The bot, as the console sees it: tools called by name. Any other error than the two above means it is out of reach. */
export interface BotClient {
  call(name: string, args?: Record<string, unknown>): Promise<unknown>;
}

const CALL_TIMEOUT_MS = 8_000;

/** The bot through its MCP server, usually behind the SSH tunnel. Connects at the first call, and again after a failure. */
export function mcpBotClient(options: { url: string; token: string; timeoutMs?: number }): BotClient {
  const { timeoutMs = CALL_TIMEOUT_MS } = options;
  let connecting: Promise<Client> | undefined;

  async function connect(): Promise<Client> {
    const client = new Client({ name: 'ttc-bot-console', version: '0.1.0' });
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
      timer = setTimeout(() => reject(new Error(`no answer within ${timeoutMs} ms`)), timeoutMs);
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

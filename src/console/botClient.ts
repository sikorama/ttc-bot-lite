import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

/** The bot understood the call and refused it; the message says why. */
export class BotRefusal extends Error {}

/** The bot, as the console sees it: tools called by name. Any error but a BotRefusal means it is out of reach. */
export interface BotClient {
  call(name: string, args?: Record<string, unknown>): Promise<unknown>;
}

const CALL_TIMEOUT_MS = 8_000;

/** The bot through its MCP server, usually behind the SSH tunnel. Connects at the first call, and again after a failure. */
export function mcpBotClient(options: { url: string; token: string }): BotClient {
  let connecting: Promise<Client> | undefined;

  async function connect(): Promise<Client> {
    const client = new Client({ name: 'ttc-bot-console', version: '0.1.0' });
    const transport = new StreamableHTTPClientTransport(new URL(options.url), {
      requestInit: { headers: { Authorization: `Bearer ${options.token}` } },
    });
    await client.connect(transport, { timeout: CALL_TIMEOUT_MS });
    return client;
  }

  return {
    async call(name, args = {}) {
      let result;
      try {
        connecting ??= connect();
        const client = await connecting;
        result = await client.callTool({ name, arguments: args }, undefined, { timeout: CALL_TIMEOUT_MS });
      } catch (error) {
        connecting = undefined;
        throw error;
      }
      const [content] = result.content as { type: string; text?: string }[];
      const text = content?.text ?? '';
      if (result.isError) throw new BotRefusal(text);
      return JSON.parse(text) as unknown;
    },
  };
}

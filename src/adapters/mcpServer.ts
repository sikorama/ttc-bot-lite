import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { Core } from '../core/core.ts';
import { ToolError, type ToolImage } from '../core/feature.ts';

/** Only loopback: the MCP is reached through an SSH tunnel (ADR 0001). */
export const MCP_HOST = '127.0.0.1';
export const MCP_PATH = '/mcp';

/** True when the Authorization header carries exactly `Bearer <token>`. */
export function bearerMatches(header: string | undefined, token: string): boolean {
  const match = /^Bearer (.+)$/.exec(header ?? '');
  if (!match) return false;
  const given = Buffer.from(match[1] as string);
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

type ToolContent =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: string; data: string };

function hasImages(result: unknown): result is { images: ToolImage[] } {
  return typeof result === 'object' && result !== null && Array.isArray((result as { images?: unknown }).images);
}

/**
 * MCP content of a tool result: the result as a JSON text block, then its
 * `images`, if any, as base64 image blocks (left out of the JSON).
 */
export function toolContent(result: unknown): ToolContent[] {
  if (!hasImages(result)) return [{ type: 'text', text: JSON.stringify(result ?? null, null, 2) }];
  const { images, ...rest } = result;
  return [
    { type: 'text', text: JSON.stringify(rest, null, 2) },
    ...images.map((image): ToolContent => ({ type: 'image', mimeType: image.mimeType, data: image.data.toString('base64') })),
  ];
}

export interface McpServerOptions {
  core: Pick<Core, 'listTools' | 'callTool'>;
  token: string;
  port: number;
  log(message: string): void;
}

/**
 * Streamable HTTP MCP server, stateless: one SDK server and transport per
 * request, so a bot restart loses no session. It checks the bearer token,
 * then hands tools/list and tools/call to the core.
 */
export function startMcpServer(options: McpServerOptions): Promise<http.Server> {
  const { core, token, log } = options;

  const httpServer = http.createServer(async (req, res) => {
    if (new URL(req.url ?? '/', 'http://localhost').pathname !== MCP_PATH) {
      res.writeHead(404).end();
      return;
    }
    if (!bearerMatches(req.headers.authorization, token)) {
      res.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end();
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' }).end();
      return;
    }

    const server = buildServer(core, log);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (error) {
      log(`MCP: request failed: ${(error as Error).message}`);
      if (!res.headersSent) res.writeHead(500).end();
    }
  });

  return new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(options.port, MCP_HOST, () => {
      httpServer.off('error', reject);
      resolve(httpServer);
    });
  });
}

function buildServer(core: McpServerOptions['core'], log: (message: string) => void): Server {
  const server = new Server({ name: 'ttc-bot', version: '0.1.0' }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: core.listTools().map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema as { type: 'object'; [key: string]: unknown },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      const result = await core.callTool(request.params.name, request.params.arguments ?? {});
      return { content: toolContent(result) };
    } catch (error) {
      if (!(error instanceof ToolError)) log(`MCP: tool ${request.params.name} failed: ${(error as Error).stack}`);
      const message = error instanceof ToolError ? error.message : 'Internal error, see the bot log.';
      return { isError: true, content: [{ type: 'text', text: message }] };
    }
  });

  return server;
}

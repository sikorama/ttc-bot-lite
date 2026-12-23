import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';

/** Models offered in the page, by their Claude Code alias; the first is the default. */
export const MODELS = ['haiku', 'sonnet', 'opus'] as const;
export type Model = (typeof MODELS)[number];

export interface GenerationRequest {
  model: Model;
  /** Instructions and context. */
  system: string;
  /** What to answer, as data. */
  input: string;
}

/** Writes proposals; rejects when it cannot. */
export type Generate = (request: GenerationRequest) => Promise<string[]>;

const TIMEOUT_MS = 20_000;

const OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  properties: { proposals: { type: 'array', items: { type: 'string' } } },
  required: ['proposals'],
  additionalProperties: false,
});

/** Variables of the bot's .env that Claude Code has no use for. */
const BOT_SECRETS = ['CHANNEL_PASSWORD', 'CLIENT_ID', 'CLIENT_SECRET', 'DISCORD_WEBHOOK_URL', 'MCP_TOKEN'];

/**
 * Proposals from Claude Code on this machine, with the account signed in
 * there. It gets no tool, no MCP server, no setting and no project folder:
 * whatever the chat says, it can only write text.
 */
export const claudeCode: Generate = ({ model, system, input }) =>
  new Promise((resolve, reject) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !BOT_SECRETS.includes(name)));
    const args = [
      '-p',
      ...['--model', model, '--effort', 'low', '--tools', '', '--strict-mcp-config', '--setting-sources', ''],
      ...['--no-session-persistence', '--output-format', 'json', '--json-schema', OUTPUT_SCHEMA, '--system-prompt', system],
    ];
    const child = spawn('claude', args, { cwd: tmpdir(), env, timeout: TIMEOUT_MS, stdio: ['pipe', 'pipe', 'ignore'] });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (output += chunk));
    child.on('error', reject);
    child.stdin.on('error', () => {}); // the exit code tells why
    child.on('close', (code, signal) => {
      if (signal) return reject(new Error(`claude stopped after ${TIMEOUT_MS / 1000} s`));
      try {
        const result = JSON.parse(output) as { structured_output?: { proposals?: unknown }; result?: unknown };
        const proposals = result.structured_output?.proposals;
        if (!Array.isArray(proposals)) throw new Error(String(result.result ?? 'no proposal'));
        resolve(proposals.filter((p) => typeof p === 'string'));
      } catch (error) {
        reject(new Error(`claude failed (code ${code}): ${(error as Error).message}`));
      }
    });
    child.stdin.end(input);
  });

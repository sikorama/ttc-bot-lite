/** Bot configuration, read from the environment at startup. */
export interface Config {
  /** Login of the bot account in the chat. */
  botLogin: string;
  /** IRC token of the bot account, without the `oauth:` prefix. */
  ircToken: string;
  /** Helix application credentials. */
  clientId: string;
  clientSecret: string;
  /** Login of the channel the bot serves, lower case. */
  channel: string;
  discordWebhookUrl: string;
  /** Bearer token required by the MCP server. */
  mcpToken: string;
  mcpPort: number;
  /** Id of the channel's YouTube channel. */
  youtubeChannel: string;
  databasePath: string;
}

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Obligatory variables, secrets among them. */
export const REQUIRED = [
  'CHANNEL_NAME',
  'CHANNEL_PASSWORD',
  'CLIENT_ID',
  'CLIENT_SECRET',
  'DISCORD_WEBHOOK_URL',
  'MCP_TOKEN',
] as const;

const DEFAULT_YOUTUBE_CHANNEL = 'UCzyCf-jkUW3DGzF2XitYDSw';

const MIN_MCP_TOKEN_LENGTH = 32;

export const DEFAULT_DATABASE_PATH = 'data/ttc-bot.sqlite';

/** Login of the channel served, lower case: TWITCH_CHANNEL, thetangerineclub when not set. */
export function channelOf(env: Record<string, string | undefined>): string {
  return (env.TWITCH_CHANNEL?.trim() || 'thetangerineclub').toLowerCase();
}

/** Reads the configuration; throws a ConfigError naming what is missing or wrong. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const value = (name: string) => env[name]?.trim() || undefined;

  const missing = REQUIRED.filter((name) => !value(name));
  if (missing.length > 0) {
    throw new ConfigError(`Missing environment variables: ${missing.join(', ')}`);
  }
  const get = (name: (typeof REQUIRED)[number]) => value(name) as string;

  const mcpToken = get('MCP_TOKEN');
  if (mcpToken.length < MIN_MCP_TOKEN_LENGTH) {
    throw new ConfigError(`MCP_TOKEN must be at least ${MIN_MCP_TOKEN_LENGTH} characters long`);
  }

  const rawPort = value('MCP_PORT') ?? '8787';
  const mcpPort = Number(rawPort);
  if (!Number.isInteger(mcpPort) || mcpPort < 1 || mcpPort > 65535) {
    throw new ConfigError(`MCP_PORT must be a port number (1-65535), got "${rawPort}"`);
  }

  return {
    botLogin: get('CHANNEL_NAME').toLowerCase(),
    ircToken: get('CHANNEL_PASSWORD').replace(/^oauth:/, ''),
    clientId: get('CLIENT_ID'),
    clientSecret: get('CLIENT_SECRET'),
    channel: channelOf(env),
    discordWebhookUrl: get('DISCORD_WEBHOOK_URL'),
    mcpToken,
    mcpPort,
    youtubeChannel: value('YOUTUBE_CHANNEL') ?? DEFAULT_YOUTUBE_CHANNEL,
    databasePath: value('DATABASE_PATH') ?? DEFAULT_DATABASE_PATH,
  };
}

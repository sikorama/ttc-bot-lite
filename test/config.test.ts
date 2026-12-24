import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, ConfigError } from '../src/config.ts';

const complete = {
  CHANNEL_NAME: 'ttcbot',
  CHANNEL_PASSWORD: 'irc-token',
  CLIENT_ID: 'client-id',
  CLIENT_SECRET: 'client-secret',
  DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/1/abc',
  MCP_TOKEN: 'x'.repeat(32),
};

test('a complete environment gives the configuration, with defaults for the optional variables', () => {
  assert.deepEqual(loadConfig(complete), {
    botLogin: 'ttcbot',
    ircToken: 'irc-token',
    clientId: 'client-id',
    clientSecret: 'client-secret',
    channel: 'thetangerineclub',
    discordWebhookUrl: 'https://discord.com/api/webhooks/1/abc',
    mcpToken: 'x'.repeat(32),
    mcpPort: 8787,
    youtubeChannel: 'UCzyCf-jkUW3DGzF2XitYDSw',
    databasePath: 'data/ttc-bot.sqlite',
  });
});

test('optional variables override the defaults', () => {
  const config = loadConfig({
    ...complete,
    TWITCH_CHANNEL: 'OtherChannel',
    MCP_PORT: '9000',
    DATABASE_PATH: '/var/lib/ttc/bot.sqlite',
  });
  assert.equal(config.channel, 'otherchannel');
  assert.equal(config.mcpPort, 9000);
  assert.equal(config.databasePath, '/var/lib/ttc/bot.sqlite');
});

test('the IRC token is accepted with or without its oauth: prefix', () => {
  assert.equal(loadConfig({ ...complete, CHANNEL_PASSWORD: 'oauth:irc-token' }).ircToken, 'irc-token');
});

test('every missing required variable is named in one error', () => {
  const { CLIENT_SECRET: _a, MCP_TOKEN: _b, ...env } = complete;
  assert.throws(
    () => loadConfig({ ...env, DISCORD_WEBHOOK_URL: '  ' }),
    (error: unknown) =>
      error instanceof ConfigError &&
      error.message ===
        'Missing environment variables: CLIENT_SECRET, DISCORD_WEBHOOK_URL, MCP_TOKEN',
  );
});

test('an MCP token shorter than 32 characters is refused', () => {
  assert.throws(() => loadConfig({ ...complete, MCP_TOKEN: 'short' }), {
    name: 'ConfigError',
    message: 'MCP_TOKEN must be at least 32 characters long',
  });
});

test('an MCP port that is not a port number is refused', () => {
  for (const MCP_PORT of ['abc', '0', '70000', '80.5']) {
    assert.throws(() => loadConfig({ ...complete, MCP_PORT }), {
      name: 'ConfigError',
      message: `MCP_PORT must be a port number (1-65535), got "${MCP_PORT}"`,
    });
  }
});

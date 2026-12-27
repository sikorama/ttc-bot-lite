import type Database from 'better-sqlite3';
import { ToolError, type Feature } from '../core/feature.ts';

/** Reads a setting stored as text; undefined when never set. */
export function getSetting(db: Database.Database, key: string): string | undefined {
  return db.prepare('SELECT value FROM settings WHERE key = ?').pluck().get(key) as string | undefined;
}

export function setSetting(db: Database.Database, key: string, value: string, now: string): void {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, now);
}

/**
 * The switches the owner toggles through the MCP, with their value until
 * first set. Add a line here for a new switch; it is stored as setting
 * `switch.<name>`.
 */
export const SWITCHES = {
  salutations: { description: 'Greets viewers a while after their first message: one in two, and every raider.', default: true },
  offline_salutations: { description: 'Greets viewers outside a stream too.', default: false },
  so_shoutout: { description: "Shoutout on a mod's !so @streamer.", default: true },
  raid_shoutout: { description: 'Shoutout of a streamer who raids the channel.', default: true },
  replies: { description: 'Replies on its own to viewers who address the bot.', default: true },
} as const satisfies Record<string, { description: string; default: boolean }>;

export type SwitchName = keyof typeof SWITCHES;

const SWITCH_NAMES = Object.keys(SWITCHES) as SwitchName[];

function isSwitchName(name: unknown): name is SwitchName {
  return typeof name === 'string' && Object.hasOwn(SWITCHES, name);
}

export function isSwitchOn(db: Database.Database, name: SwitchName): boolean {
  const value = getSetting(db, `switch.${name}`);
  return value === undefined ? SWITCHES[name].default : value === 'on';
}

function allSwitches(db: Database.Database): Record<SwitchName, boolean> {
  return Object.fromEntries(SWITCH_NAMES.map((name) => [name, isSwitchOn(db, name)])) as Record<SwitchName, boolean>;
}

/** Settings stored as key/value, and the MCP tools on switches. */
export const switches: Feature = {
  name: 'switches',
  migrations: [
    {
      id: 'settings-001',
      sql: `CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`,
    },
  ],
  tools: {
    get_switches: {
      description: `Reads the switches (true: on). ${Object.entries(SWITCHES)
        .map(([name, s]) => `${name}: ${s.description}`)
        .join(' ')}`,
      inputSchema: { type: 'object', properties: {} },
      run(_args, ctx) {
        return allSwitches(ctx.db);
      },
    },
    set_switch: {
      description: 'Turns a switch on or off, and returns every switch.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', enum: SWITCH_NAMES },
          on: { type: 'boolean' },
        },
        required: ['name', 'on'],
      },
      run(args, ctx) {
        if (!isSwitchName(args.name)) {
          throw new ToolError(`Unknown switch: ${String(args.name)}. Known: ${SWITCH_NAMES.join(', ')}.`);
        }
        if (typeof args.on !== 'boolean') throw new ToolError('on must be a boolean.');
        setSetting(ctx.db, `switch.${args.name}`, args.on ? 'on' : 'off', ctx.nowIso());
        return allSwitches(ctx.db);
      },
    },
  },
};

import { ToolError, type Context, type Feature } from '../core/feature.ts';

/** Production types published from the MCP client, after review. */
export const PRODUCTION_TYPES = ['thanks', 'monthly_ranking'] as const;
export type ProductionType = (typeof PRODUCTION_TYPES)[number];

export interface PublishedProduction {
  periodStart: string | null;
  periodEnd: string;
  publishedAt: string;
}

/** The last published production of a type, by covered period, or undefined. */
export function lastPublished(ctx: Context, type: ProductionType): PublishedProduction | undefined {
  return ctx.db
    .prepare(
      `SELECT period_start AS periodStart, period_end AS periodEnd, published_at AS publishedAt
       FROM productions WHERE type = ? ORDER BY period_end DESC, id DESC LIMIT 1`,
    )
    .get(type) as PublishedProduction | undefined;
}

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

async function publish(args: Record<string, unknown>, ctx: Context) {
  const { type, text, periodStart = null, periodEnd } = args;
  if (!PRODUCTION_TYPES.includes(type as ProductionType)) {
    throw new ToolError(`type must be one of ${PRODUCTION_TYPES.join(', ')}`);
  }
  if (typeof text !== 'string' || text.trim() === '') throw new ToolError('text must be a non-empty string');
  if (periodStart !== null && !isIsoDate(periodStart)) throw new ToolError('periodStart must be an ISO 8601 date or null');
  if (!isIsoDate(periodEnd)) throw new ToolError('periodEnd must be an ISO 8601 date');
  const start = periodStart === null ? null : new Date(periodStart).toISOString();
  const end = new Date(periodEnd).toISOString();
  if (start !== null && start > end) throw new ToolError('periodStart must not be after periodEnd');

  await ctx.discord.send(text);
  const publishedAt = ctx.nowIso();
  ctx.db
    .prepare('INSERT INTO productions (type, period_start, period_end, published_at, text) VALUES (?, ?, ?, ?, ?)')
    .run(type, start, end, publishedAt, text);
  return { type, periodStart: start, periodEnd: end, publishedAt };
}

/** Productions written by the MCP client and published on Discord by the bot. */
export const productions: Feature = {
  name: 'productions',
  migrations: [
    {
      id: 'productions-001',
      sql: `CREATE TABLE productions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL CHECK (type IN ('thanks', 'monthly_ranking')),
        period_start TEXT,
        period_end TEXT NOT NULL,
        published_at TEXT NOT NULL,
        text TEXT NOT NULL
      );
      CREATE INDEX productions_type_period_end ON productions (type, period_end);`,
    },
  ],
  tools: {
    publish_production: {
      description:
        'Posts a reviewed text on Discord and records it as a published production, with its type and covered period. For a thanks, pass the periodStart and periodEnd returned by get_thanks_data: the next thanks starts after periodEnd.',
      inputSchema: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: [...PRODUCTION_TYPES] },
          text: { type: 'string', description: 'The reviewed text, posted as is.' },
          periodStart: { type: ['string', 'null'], description: 'Start of the covered period (ISO 8601, exclusive), null from the start of the data.' },
          periodEnd: { type: 'string', description: 'End of the covered period (ISO 8601, inclusive).' },
        },
        required: ['type', 'text', 'periodEnd'],
        additionalProperties: false,
      },
      run: publish,
    },
  },
};

import { ToolError, type Context, type Feature } from '../core/feature.ts';

/** Support categories of the ranking, with the support types they gather and what they add up. */
const CATEGORIES = {
  subs: { types: ['sub', 'resub'], total: 'count(*)' },
  gifts: { types: ['gift'], total: 'sum(s.quantity)' },
  bits: { types: ['bits'], total: 'sum(s.amount)' },
  tips: { types: ['tip'], total: 'sum(s.amount)' },
} as const;

type Category = keyof typeof CATEGORIES;

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** Bounds of a calendar month in UTC: [periodStart, periodEnd). */
function monthBounds(month: unknown): { periodStart: string; periodEnd: string } {
  const match = typeof month === 'string' ? MONTH.exec(month) : null;
  if (!match) throw new ToolError('month must be a calendar month, YYYY-MM');
  const year = Number(match[1]);
  const index = Number(match[2]) - 1;
  return {
    periodStart: new Date(Date.UTC(year, index, 1)).toISOString(),
    periodEnd: new Date(Date.UTC(year, index + 1, 1)).toISOString(),
  };
}

function rankSupports(ctx: Context, category: Category, periodStart: string, periodEnd: string) {
  const { types, total } = CATEGORIES[category];
  return ctx.db
    .prepare(
      `SELECT s.viewer_id AS viewerId,
              coalesce(v.login, s.viewer_login) AS login,
              v.display_name AS displayName,
              ${total} AS total
       FROM supports s LEFT JOIN viewers v ON v.id = s.viewer_id
       WHERE s.type IN (${types.map(() => '?').join(', ')})
         AND s.anonymous = 0
         AND s.received_at >= ? AND s.received_at < ?
         AND coalesce(v.login, s.viewer_login) NOT IN (SELECT login FROM ignored_bots)
       GROUP BY coalesce(s.viewer_id, s.viewer_login)
       ORDER BY total DESC, login`,
    )
    .all(...types, periodStart, periodEnd);
}

function rankPresences(ctx: Context, periodStart: string, periodEnd: string) {
  return ctx.db
    .prepare(
      `SELECT p.viewer_id AS viewerId, v.login AS login, v.display_name AS displayName, count(*) AS total
       FROM presences p
       JOIN streams st ON st.id = p.stream_id
       JOIN viewers v ON v.id = p.viewer_id
       WHERE st.started_at >= ? AND st.started_at < ?
         AND v.login NOT IN (SELECT login FROM ignored_bots)
       GROUP BY p.viewer_id
       ORDER BY total DESC, login`,
    )
    .all(periodStart, periodEnd);
}

/**
 * Ranking of a calendar month (UTC): viewers by support category, and by
 * number of streams with a presence, a stream counting for the month it
 * started in. Ignored bots and anonymous gifts are not ranked. The MCP client
 * writes the ranking and publishes it with publish_production.
 */
function rankMonth(args: Record<string, unknown>, ctx: Context) {
  const { periodStart, periodEnd } = monthBounds(args.month);
  const supports = Object.fromEntries(
    (Object.keys(CATEGORIES) as Category[]).map((category) => [
      category,
      rankSupports(ctx, category, periodStart, periodEnd),
    ]),
  );
  return { month: args.month, periodStart, periodEnd, supports, presences: rankPresences(ctx, periodStart, periodEnd) };
}

export const monthlyRanking: Feature = {
  name: 'monthlyRanking',
  tools: {
    get_monthly_ranking: {
      description:
        'Ranking of a calendar month (UTC): viewers by support category (subs and resubs counted, gifted subs, bits, tip amount) and by number of streams with a presence. Ignored bots and anonymous gifts are not ranked. Publish the reviewed text with publish_production, type monthly_ranking, passing back periodStart and periodEnd.',
      inputSchema: {
        type: 'object',
        properties: { month: { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$', description: 'Calendar month, YYYY-MM.' } },
        required: ['month'],
        additionalProperties: false,
      },
      run: rankMonth,
    },
  },
};

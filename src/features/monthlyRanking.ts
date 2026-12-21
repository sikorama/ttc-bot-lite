import { ToolError, type Context, type Feature } from '../core/feature.ts';
import { notIgnoredBotSql } from './ignoredBots.ts';
import { supportTotals, type SupportTotal, type SupportType } from './supports.ts';

/** Support categories of the ranking, with the support types they gather and what they add up. */
const CATEGORIES: Record<string, { types: SupportType[]; total(t: SupportTotal): number }> = {
  subs: { types: ['sub', 'resub'], total: (t) => t.count },
  gifts: { types: ['gift'], total: (t) => t.quantity ?? 0 },
  bits: { types: ['bits'], total: (t) => t.amount ?? 0 },
  tips: { types: ['tip'], total: (t) => t.amount ?? 0 },
};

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

interface Ranked {
  viewerId: string | null;
  login: string | null;
  displayName: string | null;
  total: number;
}

/** Viewers of a category, by decreasing total; anonymous gifts are not ranked. */
function rankSupports(totals: SupportTotal[], category: string): Ranked[] {
  const { types, total } = CATEGORIES[category]!;
  const byViewer = new Map<string, Ranked>();
  for (const t of totals) {
    if (t.anonymous || !types.includes(t.type)) continue;
    const key = t.viewerId ?? `login:${t.login}`;
    const ranked = byViewer.get(key) ?? { viewerId: t.viewerId, login: t.login, displayName: t.displayName, total: 0 };
    ranked.total += total(t);
    byViewer.set(key, ranked);
  }
  return [...byViewer.values()].sort((a, b) => b.total - a.total || (a.login ?? '').localeCompare(b.login ?? ''));
}

function rankPresences(ctx: Context, periodStart: string, periodEnd: string) {
  return ctx.db
    .prepare(
      `SELECT p.viewer_id AS viewerId, v.login AS login, v.display_name AS displayName, count(*) AS total
       FROM presences p
       JOIN streams st ON st.id = p.stream_id
       JOIN viewers v ON v.id = p.viewer_id
       WHERE st.started_at >= ? AND st.started_at < ?
         AND ${notIgnoredBotSql('v.login')}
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
  const totals = supportTotals(ctx.db, periodStart, periodEnd);
  const supports = Object.fromEntries(
    Object.keys(CATEGORIES).map((category) => [category, rankSupports(totals, category)]),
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

import type { Context, Feature } from '../core/feature.ts';
import { lastPublished } from './productions.ts';

/**
 * Data for the next thanks: supports by viewer and type, anonymous gifts
 * included, received in (periodStart, periodEnd], periodStart being the end of
 * the period of the last published thanks. The bot does not write the
 * thanks: the MCP client does, and publishes it with publish_production.
 */
function thanksData(ctx: Context) {
  const periodStart = lastPublished(ctx, 'thanks')?.periodEnd ?? null;
  const periodEnd = ctx.nowIso();
  const supports = ctx.db
    .prepare(
      `SELECT s.viewer_id AS viewerId,
              coalesce(v.login, s.viewer_login) AS login,
              v.display_name AS displayName,
              s.anonymous AS anonymous,
              s.type AS type,
              count(*) AS count,
              sum(s.quantity) AS quantity,
              sum(s.amount) AS amount
       FROM supports s LEFT JOIN viewers v ON v.id = s.viewer_id
       WHERE (@periodStart IS NULL OR s.received_at > @periodStart) AND s.received_at <= @periodEnd
       GROUP BY s.anonymous, coalesce(s.viewer_id, s.viewer_login), s.type
       ORDER BY s.anonymous DESC, login, s.type`,
    )
    .all({ periodStart, periodEnd }) as { anonymous: number }[];
  // Mod status comes from chat badges; last_seen_at is the viewer's last message or support.
  const mods = ctx.db
    .prepare(
      `SELECT id AS viewerId, login, display_name AS displayName
       FROM viewers
       WHERE is_mod = 1 AND (@periodStart IS NULL OR last_seen_at > @periodStart)
       ORDER BY login`,
    )
    .all({ periodStart });
  return {
    periodStart,
    periodEnd,
    supports: supports.map((row) => ({ ...row, anonymous: row.anonymous === 1 })),
    mods,
  };
}

export const thanks: Feature = {
  name: 'thanks',
  tools: {
    get_thanks_data: {
      description:
        'Data for the next thanks: supports (by viewer and type, anonymous gifts included) and mods seen since the last published thanks, or since the start of the data. Pass periodStart and periodEnd back to publish_production with the reviewed text.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      run: (_args, ctx) => thanksData(ctx),
    },
  },
};

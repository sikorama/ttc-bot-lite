import type { Context, Feature } from '../core/feature.ts';
import { lastPublished } from './productions.ts';
import { supportTotals } from './supports.ts';

/** Twitch's own account, the gifter of the subs it adds to a viewer's batch. */
const TWITCH_ID = '12826';

/**
 * Data for the next thanks: supports by viewer and type, anonymous gifts
 * included but not Twitch's own, and the mods seen in the chat (the
 * broadcaster is not thanked),
 * over [periodStart, periodEnd), periodStart being the end of the period of
 * the last published thanks. The bot does not write the thanks: the MCP
 * client does, and publishes it with publish_production.
 */
function thanksData(ctx: Context) {
  const periodStart = lastPublished(ctx, 'thanks')?.periodEnd ?? null;
  const periodEnd = ctx.nowIso();
  const supports = supportTotals(ctx.db, periodStart, periodEnd)
    .filter((support) => support.viewerId !== TWITCH_ID)
    .sort(
      (a, b) =>
        Number(b.anonymous) - Number(a.anonymous) ||
        (a.login ?? '').localeCompare(b.login ?? '') ||
        a.type.localeCompare(b.type),
    )
    .map(({ viewerId, login, displayName, anonymous, type, count, quantity, amount }) => ({
      viewerId,
      login,
      displayName,
      anonymous,
      type,
      count,
      quantity,
      amount,
    }));
  // Mod status comes from chat badges; last_seen_at is the viewer's last message or support.
  const mods = ctx.db
    .prepare(
      `SELECT id AS viewerId, login, display_name AS displayName
       FROM viewers
       WHERE is_mod = 1 AND is_broadcaster = 0
         AND (@periodStart IS NULL OR last_seen_at >= @periodStart) AND last_seen_at < @periodEnd
       ORDER BY login`,
    )
    .all({ periodStart, periodEnd });
  return { periodStart, periodEnd, supports, mods };
}

export const thanks: Feature = {
  name: 'thanks',
  tools: {
    get_thanks_data: {
      description:
        'Data for the next thanks: supports (by viewer and type, anonymous gifts included) and mods (not the broadcaster) seen from the end of the last published thanks, or from the start of the data, until now. Ignored bots and the subs offered by Twitch itself are left out. Pass periodStart and periodEnd back to publish_production with the reviewed text.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      run: (_args, ctx) => thanksData(ctx),
    },
  },
};

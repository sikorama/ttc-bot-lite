import type { Context, Feature } from '../core/feature.ts';
import { SUPPORT_TYPES, supportTotals, type SupportTotal, type SupportType } from './supports.ts';

interface ClosedStream {
  startedAt: string;
  endedAt: string;
  closedAt: string;
}

/** "2h 15m", "45m". */
function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

function buildStreamSummary(ctx: Context, streamId: number): string {
  const stream = ctx.db
    .prepare('SELECT started_at AS startedAt, ended_at AS endedAt, closed_at AS closedAt FROM streams WHERE id = ?')
    .get(streamId) as ClosedStream;
  const date = stream.startedAt.slice(0, 10);
  const duration = formatDuration(Date.parse(stream.endedAt) - Date.parse(stream.startedAt));
  const title = `Stream summary, ${date} (${duration})`;
  const present = presentViewers(ctx, streamId);
  const raids = raidsReceived(ctx, streamId);
  const supports = supportsReceived(ctx, stream);
  if (present.length === 0 && raids.length === 0 && supports.length === 0) {
    return `${title}: no support, no raid, nobody present.`;
  }
  return [
    title,
    ...(supports.length ? ['Supports:', ...supports.map((line) => `- ${line}`)] : ['Supports: none']),
    `Raids: ${raids.join(', ') || 'none'}`,
    present.length ? `Present (${present.length}): ${present.join(', ')}` : 'Present (0)',
  ].join('\n');
}

type Named = SupportTotal & { name: string };

/** How each type of support is listed, in this order. */
const SUPPORT_LINES: Record<SupportType, { label: string; format(t: Named): string }> = {
  sub: { label: 'Subs', format: (t) => (t.count > 1 ? `${t.name} ×${t.count}` : t.name) },
  resub: { label: 'Resubs', format: (t) => `${t.name} (${t.cumulativeMonths} months)` },
  gift: { label: 'Gifts', format: (t) => `${t.name} ×${t.quantity}` },
  bits: { label: 'Bits', format: (t) => `${t.name} ${t.amount}` },
  tip: { label: 'Tips', format: (t) => `${t.name} $${t.amount!.toFixed(2)}` },
};

/**
 * One line per type of support received from the start of the stream to the
 * moment it closed (grace period included), totalled by viewer in order of
 * first support; anonymous gifts together.
 */
function supportsReceived(ctx: Context, stream: ClosedStream): string[] {
  const totals: Named[] = supportTotals(ctx.db, stream.startedAt, stream.closedAt).map((t) => ({
    ...t,
    name: t.anonymous ? 'anonymous' : (t.displayName ?? t.login ?? '?'),
  }));
  return SUPPORT_TYPES.flatMap((type) => {
    const { label, format } = SUPPORT_LINES[type];
    const ofType = totals.filter((t) => t.type === type);
    return ofType.length ? [`${label}: ${ofType.map(format).join(', ')}`] : [];
  });
}

/** Raids received during the stream, in order. */
function raidsReceived(ctx: Context, streamId: number): string[] {
  const rows = ctx.db
    .prepare('SELECT raider_display_name AS name, viewer_count AS viewers FROM raids WHERE stream_id = ? ORDER BY id')
    .all(streamId) as { name: string; viewers: number }[];
  return rows.map((r) => `${r.name} (${r.viewers} ${r.viewers === 1 ? 'viewer' : 'viewers'})`);
}

/** Display names of the viewers present, in order of arrival. */
function presentViewers(ctx: Context, streamId: number): string[] {
  const rows = ctx.db
    .prepare(
      `SELECT COALESCE(v.display_name, p.viewer_id) AS name
       FROM presences p LEFT JOIN viewers v ON v.id = p.viewer_id
       WHERE p.stream_id = ? ORDER BY p.first_message_at, p.rowid`,
    )
    .all(streamId) as { name: string }[];
  return rows.map((r) => r.name);
}

/** Posts the stream summary on Discord when a stream closes. */
export const streamSummaries: Feature = {
  name: 'streamSummaries',
  on: {
    async streamClosed(event, ctx) {
      await ctx.discord.send(buildStreamSummary(ctx, event.streamId));
    },
  },
};

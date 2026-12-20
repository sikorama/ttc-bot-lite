import type { Context, Feature } from '../core/feature.ts';

interface ClosedStream {
  startedAt: string;
  endedAt: string;
}

/** "2h 15m", "45m". */
function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

function buildReport(ctx: Context, streamId: number): string {
  const stream = ctx.db
    .prepare('SELECT started_at AS startedAt, ended_at AS endedAt FROM streams WHERE id = ?')
    .get(streamId) as ClosedStream;
  const date = stream.startedAt.slice(0, 10);
  const duration = formatDuration(Date.parse(stream.endedAt) - Date.parse(stream.startedAt));
  const title = `Stream report, ${date} (${duration})`;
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

interface SupportTotal {
  type: string;
  name: string;
  count: number;
  amount: number | null;
  months: number | null;
}

const SUPPORT_TYPES: { type: string; label: string; format(t: SupportTotal): string }[] = [
  { type: 'sub', label: 'Subs', format: (t) => (t.count > 1 ? `${t.name} ×${t.count}` : t.name) },
  { type: 'resub', label: 'Resubs', format: (t) => `${t.name} (${t.months} months)` },
  { type: 'gift', label: 'Gifts', format: (t) => `${t.name} ×${t.count}` },
  { type: 'bits', label: 'Bits', format: (t) => `${t.name} ${t.amount}` },
  { type: 'tip', label: 'Tips', format: (t) => `${t.name} $${t.amount!.toFixed(2)}` },
];

/**
 * One line per type of support received between the start and the end of the
 * stream, totalled by viewer in order of first support; anonymous gifts together.
 */
function supportsReceived(ctx: Context, stream: ClosedStream): string[] {
  const totals = ctx.db
    .prepare(
      `SELECT s.type,
              CASE WHEN s.anonymous THEN 'anonymous' ELSE COALESCE(v.display_name, s.viewer_login) END AS name,
              SUM(COALESCE(s.quantity, 1)) AS count,
              SUM(s.amount) AS amount,
              MAX(s.cumulative_months) AS months
       FROM supports s LEFT JOIN viewers v ON v.id = s.viewer_id
       WHERE s.received_at >= ? AND s.received_at <= ?
       GROUP BY s.type, s.anonymous, COALESCE(s.viewer_id, s.viewer_login)
       ORDER BY MIN(s.id)`,
    )
    .all(stream.startedAt, stream.endedAt) as SupportTotal[];
  return SUPPORT_TYPES.flatMap(({ type, label, format }) => {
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

/** Posts the stream report on Discord when a stream closes. */
export const streamReports: Feature = {
  name: 'streamReports',
  on: {
    async streamClosed(event, ctx) {
      await ctx.discord.send(buildReport(ctx, event.streamId));
    },
  },
};

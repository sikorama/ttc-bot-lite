import type { Context, Feature } from '../core/feature.ts';
import { PartlySentError } from '../core/ports.ts';
import { escapeMarkdown } from './discordText.ts';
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

function countViewers(count: number): string {
  return `${count} ${count === 1 ? 'viewer' : 'viewers'}`;
}

function buildStreamSummary(ctx: Context, streamId: number): string {
  const stream = ctx.db
    .prepare('SELECT started_at AS startedAt, ended_at AS endedAt, closed_at AS closedAt FROM streams WHERE id = ?')
    .get(streamId) as ClosedStream;
  const date = stream.startedAt.slice(0, 10);
  const duration = formatDuration(Date.parse(stream.endedAt) - Date.parse(stream.startedAt));
  const title = `**Stream summary, ${date} (${duration})**`;
  const present = countPresent(ctx, streamId);
  const raids = raidsReceived(ctx, streamId);
  const supports = supportsReceived(ctx, stream);
  if (present === 0 && raids.length === 0 && supports.length === 0) {
    return `${title}: no support, no raid, nobody present.`;
  }
  return [
    title,
    '',
    ...(supports.length ? ['**Supports**', ...supports, ''] : ['**Supports**: none']),
    raids.length ? `**Raids (${raids.length})**: ${raids.join(', ')}` : '**Raids**: none',
    `**Present**: ${countViewers(present)}`,
  ].join('\n');
}

type Named = SupportTotal & { name: string };

interface SupportLine {
  label: string;
  /** What orders the viewers, the largest first. */
  value(t: Named): number;
  /** The total in parentheses after the label. */
  total(totals: Named[]): string;
  format(t: Named): string;
}

function sum(totals: Named[], value: (t: Named) => number): number {
  return totals.reduce((acc, t) => acc + value(t), 0);
}

const count = (t: Named) => t.count;
const quantity = (t: Named) => t.quantity ?? 0;
const amount = (t: Named) => t.amount ?? 0;

/** How each type of support is listed, in this order. */
const SUPPORT_LINES: Record<SupportType, SupportLine> = {
  sub: {
    label: 'Subs',
    value: count,
    total: (totals) => String(sum(totals, count)),
    format: (t) => (t.count > 1 ? `${t.name} ×${t.count}` : t.name),
  },
  resub: {
    label: 'Resubs',
    value: (t) => t.cumulativeMonths ?? 0,
    total: (totals) => String(sum(totals, count)),
    format: (t) => `${t.name} (${t.cumulativeMonths} months)`,
  },
  gift: {
    label: 'Gifted subs',
    value: quantity,
    total: (totals) => String(sum(totals, quantity)),
    format: (t) => `${t.name} ×${t.quantity}`,
  },
  bits: {
    label: 'Bits',
    value: amount,
    total: (totals) => sum(totals, amount).toLocaleString('en-US'),
    format: (t) => `${t.name} ${t.amount}`,
  },
  tip: {
    label: 'Tips',
    value: amount,
    total: (totals) => `$${sum(totals, amount).toFixed(2)}`,
    format: (t) => `${t.name} $${amount(t).toFixed(2)}`,
  },
};

/**
 * One line per type of support received from the start of the stream to the
 * moment it closed (grace period included), totalled by viewer, the largest
 * first; anonymous gifts together.
 */
function supportsReceived(ctx: Context, stream: ClosedStream): string[] {
  const totals: Named[] = supportTotals(ctx.db, stream.startedAt, stream.closedAt).map((t) => ({
    ...t,
    name: t.anonymous ? 'anonymous' : escapeMarkdown(t.displayName ?? t.login ?? '?'),
  }));
  return SUPPORT_TYPES.flatMap((type) => {
    const { label, value, total, format } = SUPPORT_LINES[type];
    const ofType = totals.filter((t) => t.type === type).sort((a, b) => value(b) - value(a));
    return ofType.length ? [`- **${label} (${total(ofType)})**: ${ofType.map(format).join(', ')}`] : [];
  });
}

/** Raids received during the stream, in order. */
function raidsReceived(ctx: Context, streamId: number): string[] {
  const rows = ctx.db
    .prepare('SELECT raider_display_name AS name, viewer_count AS viewers FROM raids WHERE stream_id = ? ORDER BY id')
    .all(streamId) as { name: string; viewers: number }[];
  return rows.map((r) => `${escapeMarkdown(r.name)} (${countViewers(r.viewers)})`);
}

function countPresent(ctx: Context, streamId: number): number {
  return ctx.db.prepare('SELECT count(*) FROM presences WHERE stream_id = ?').pluck().get(streamId) as number;
}

const RETRY_MS = 10 * 60_000;
const GIVE_UP_MS = 180 * 60_000;

/**
 * Posts a summary, and tries again later when Discord refuses it, with only
 * what is left of it; a restart of the bot ends the tries.
 */
async function postWithRetry(ctx: Context, summary: string, giveUpAt: number): Promise<void> {
  try {
    await ctx.discord.send(summary);
  } catch (error) {
    const retry = ctx.clock.now() + RETRY_MS <= giveUpAt;
    ctx.log(`Stream summary not posted${retry ? ' yet' : ', gave up'} (${(error as Error).message})`);
    const left = error instanceof PartlySentError ? error.rest : summary;
    if (retry) ctx.clock.setTimeout(() => void postWithRetry(ctx, left, giveUpAt), RETRY_MS);
  }
}

/** Posts the stream summary on Discord when a stream closes. */
export const streamSummaries: Feature = {
  name: 'streamSummaries',
  on: {
    async streamClosed(event, ctx) {
      await postWithRetry(ctx, buildStreamSummary(ctx, event.streamId), ctx.clock.now() + GIVE_UP_MS);
    },
  },
};

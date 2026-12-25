import type Database from 'better-sqlite3';
import { ToolError } from '../../core/feature.ts';

const DAY_MS = 24 * 60 * 60_000;

/** A period of whole UTC days; a stream belongs to the day it started. */
export interface Period {
  /** First day, YYYY-MM-DD. */
  from: string;
  /** Last day, included; null: up to now. */
  to: string | null;
  /** The start asked for was moved to the first recorded stream. */
  shortened: boolean;
}

/** The UTC day of a time, YYYY-MM-DD. */
function dayOf(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

function dayArg(name: string, value: unknown): string {
  const time = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value) : NaN;
  // Date.parse accepts February 30th, as March 2nd.
  if (Number.isNaN(time) || dayOf(time) !== value) throw new ToolError(`${name} must be a date, YYYY-MM-DD.`);
  return value as string;
}

/**
 * The period asked for by its first and last days, or undefined without any.
 * There is no presence before the first recorded stream: a period that starts
 * earlier is shortened to it, and one that ends after today goes up to now, so
 * that the images do not claim more than the data.
 */
export function readPeriod(
  db: Database.Database,
  now: number,
  args: { from?: unknown; to?: unknown },
): Period | undefined {
  if (args.from === undefined && args.to === undefined) return undefined;
  if (args.from === undefined) throw new ToolError('to needs from, the first day of the period.');
  const from = dayArg('from', args.from);
  const to = args.to === undefined ? null : dayArg('to', args.to);
  if (to !== null && to < from) throw new ToolError('to must not be before from.');
  if (from > dayOf(now)) throw new ToolError(`from is in the future: ${from}.`);

  const firstStart = db.prepare('SELECT min(started_at) FROM streams').pluck().get() as string | null;
  if (firstStart === null) throw new ToolError('No stream is recorded yet, so no viewer has a presence.');
  const first = dayOf(Date.parse(firstStart));
  if (to !== null && to < first) {
    throw new ToolError(`The period ends before the first recorded stream, on ${first}.`);
  }
  const shortened = from < first;
  return { from: shortened ? first : from, to: to !== null && to > dayOf(now) ? null : to, shortened };
}

/** Its bounds in time: [start, end), end being null up to now. */
export function periodBounds({ from, to }: Period): { start: string; end: string | null } {
  return {
    start: new Date(from).toISOString(),
    end: to === null ? null : new Date(Date.parse(to) + DAY_MS).toISOString(),
  };
}

/** The period as written on the images. */
export function periodLabel({ from, to }: Period): string {
  const day = (date: string, year: boolean) =>
    new Date(date).toLocaleDateString('en-US', {
      timeZone: 'UTC',
      month: 'short',
      day: 'numeric',
      ...(year ? { year: 'numeric' } : {}),
    });
  if (to === null) return `Seen in chat since ${day(from, true)}`;
  if (from === to) return `Seen in chat on ${day(from, true)}`;
  return `Seen in chat ${day(from, from.slice(0, 4) !== to.slice(0, 4))} – ${day(to, true)}`;
}

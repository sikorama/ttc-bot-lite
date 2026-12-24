import type { StreamObservation } from '../core/events.ts';
import type { Clock, TimerHandle } from '../core/ports.ts';
import type { HelixClient } from './helixClient.ts';

export const POLL_INTERVAL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Reads a Helix Get Streams answer. Any failure gives null rather than an
 * offline observation: the stream's 15-minute grace absorbs a missed minute,
 * while a false offline would close a stream if the API stayed down.
 */
export function observationFromStreams(status: number, body: unknown, at: number): StreamObservation | null {
  if (status !== 200 || !body || typeof body !== 'object') return null;
  const data = (body as { data?: unknown }).data;
  if (!Array.isArray(data)) return null;
  return { type: 'streamObservation', online: data.length > 0, at };
}

export interface HelixPollerOptions {
  helix: HelixClient;
  channel: string;
  clock: Clock;
  onObservation(observation: StreamObservation): Promise<void>;
  log(message: string): void;
}

/** Asks Helix whether the channel is live now, then once a minute. */
export function startHelixPoller(options: HelixPollerOptions): { stop(): void } {
  const { helix, channel, clock, log } = options;
  let timer: TimerHandle | undefined;
  let stopped = false;
  let lastOnline: boolean | undefined;

  async function poll(): Promise<void> {
    const at = clock.now();
    try {
      const { status, body } = await helix.get(`streams?user_login=${encodeURIComponent(channel)}`, REQUEST_TIMEOUT_MS);
      const observation = observationFromStreams(status, body, at);
      if (!observation) {
        log(`Helix: no observation this minute (HTTP ${status})`);
        return;
      }
      if (observation.online !== lastOnline) log(`Helix: the channel is ${observation.online ? 'online' : 'offline'}`);
      lastOnline = observation.online;
      await options.onObservation(observation);
    } catch (error) {
      log(`Helix: no observation this minute (${(error as Error).message})`);
    }
  }

  async function loop(): Promise<void> {
    await poll();
    if (!stopped) timer = clock.setTimeout(() => void loop(), POLL_INTERVAL_MS);
  }

  void loop();
  return {
    stop() {
      stopped = true;
      if (timer !== undefined) clock.clearTimeout(timer);
    },
  };
}

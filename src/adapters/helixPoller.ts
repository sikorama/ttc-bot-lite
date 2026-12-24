import type { StreamObservation } from '../core/events.ts';
import type { Clock, TimerHandle } from '../core/ports.ts';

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
  clientId: string;
  clientSecret: string;
  channel: string;
  clock: Clock;
  onObservation(observation: StreamObservation): Promise<void>;
  log(message: string): void;
}

/** Asks Helix whether the channel is live now, then once a minute. */
export function startHelixPoller(options: HelixPollerOptions): { stop(): void } {
  const { clientId, clientSecret, channel, clock, log } = options;
  let appToken: string | undefined;
  let timer: TimerHandle | undefined;
  let stopped = false;
  let lastOnline: boolean | undefined;

  async function requestAppToken(): Promise<string> {
    const response = await fetch('https://id.twitch.tv/oauth2/token', {
      method: 'POST',
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body = (await response.json()) as { access_token?: string; message?: string };
    if (!response.ok || !body.access_token) {
      throw new Error(`Helix token refused (${response.status}): ${body.message ?? 'no access_token'}`);
    }
    return body.access_token;
  }

  async function getStreams(): Promise<Response> {
    appToken ??= await requestAppToken();
    return fetch(`https://api.twitch.tv/helix/streams?user_login=${encodeURIComponent(channel)}`, {
      headers: { 'Client-Id': clientId, Authorization: `Bearer ${appToken}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  }

  async function poll(): Promise<void> {
    const at = clock.now();
    try {
      let response = await getStreams();
      if (response.status === 401) {
        // App tokens expire without a refresh token: ask for a new one, once.
        appToken = undefined;
        response = await getStreams();
      }
      const body: unknown = await response.json().catch(() => null);
      const observation = observationFromStreams(response.status, body, at);
      if (!observation) {
        log(`Helix: no observation this minute (HTTP ${response.status})`);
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

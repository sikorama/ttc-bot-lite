export interface HelixAnswer {
  status: number;
  /** The JSON body, null when it is not JSON. */
  body: unknown;
}

/** Reads Helix, the Twitch API, with an app token shared by everything that asks. */
export interface HelixClient {
  /** Answer to GET /helix/<path>, whatever its status; rejects without an answer before `timeoutMs`, token included. */
  get(path: string, timeoutMs: number): Promise<HelixAnswer>;
}

export function helixClient({ clientId, clientSecret }: { clientId: string; clientSecret: string }): HelixClient {
  let appToken: string | undefined;

  async function requestAppToken(signal: AbortSignal): Promise<string> {
    const response = await fetch('https://id.twitch.tv/oauth2/token', {
      method: 'POST',
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' }),
      signal,
    });
    const body = (await response.json()) as { access_token?: string; message?: string };
    if (!response.ok || !body.access_token) {
      throw new Error(`Helix token refused (${response.status}): ${body.message ?? 'no access_token'}`);
    }
    return body.access_token;
  }

  return {
    async get(path, timeoutMs) {
      const signal = AbortSignal.timeout(timeoutMs);
      const request = (token: string) =>
        fetch(`https://api.twitch.tv/helix/${path}`, {
          headers: { 'Client-Id': clientId, Authorization: `Bearer ${token}` },
          signal,
        });
      const token = (appToken ??= await requestAppToken(signal));
      let response = await request(token);
      if (response.status === 401) {
        // App tokens expire without a refresh token: ask for a new one, once, unless another request just did.
        if (appToken === token) appToken = undefined;
        response = await request((appToken ??= await requestAppToken(signal)));
      }
      return { status: response.status, body: await response.json().catch(() => null) };
    },
  };
}

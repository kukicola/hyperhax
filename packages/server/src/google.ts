import { createPublicKey, verify, type JsonWebKeyInput, type KeyObject } from 'node:crypto';

/** What we keep from a verified Google sign-in. */
export interface GoogleIdentity {
  /** Google's stable account id. */
  sub: string;
  email: string;
  /** The name on the Google account, used for players who have not picked one yet. */
  name: string;
}

const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);
/** Allowed clock difference between us and Google. */
const SKEW_S = 60;

/**
 * Verifies the ID tokens that the Google sign-in button hands to the browser: RS256 signature
 * against Google's published keys, issuer, audience (our client id) and expiry.
 */
export class GoogleVerifier {
  private keys = new Map<string, KeyObject>();
  private keysUntil = 0;
  private fetching: Promise<void> | null = null;
  private lastFetch = 0;

  constructor(
    readonly clientId: string,
    private readonly jwksUrl = 'https://www.googleapis.com/oauth2/v3/certs',
  ) {}

  async verify(credential: string): Promise<GoogleIdentity> {
    const parts = credential.split('.');
    if (parts.length !== 3) throw new Error('malformed token');
    const [h, p, s] = parts;
    const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as { alg?: string; kid?: string };
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new Error('unexpected token algorithm');
    const key = await this.key(header.kid);
    if (!verify('RSA-SHA256', Buffer.from(`${h}.${p}`), key, Buffer.from(s, 'base64url'))) throw new Error('bad signature');

    const claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as Record<string, unknown>;
    const now = Date.now() / 1000;
    if (!ISSUERS.has(String(claims.iss))) throw new Error('wrong issuer');
    if (claims.aud !== this.clientId) throw new Error('wrong audience');
    if (typeof claims.exp !== 'number' || claims.exp < now - SKEW_S) throw new Error('token expired');
    if (typeof claims.iat === 'number' && claims.iat > now + SKEW_S) throw new Error('token from the future');
    if (typeof claims.sub !== 'string' || !claims.sub) throw new Error('no account id');
    return {
      sub: claims.sub,
      email: typeof claims.email === 'string' ? claims.email : '',
      name: typeof claims.given_name === 'string' ? claims.given_name : typeof claims.name === 'string' ? claims.name : '',
    };
  }

  private async key(kid: string): Promise<KeyObject> {
    // Google rotates keys; an unknown kid means a refresh is due, but don't hammer the endpoint.
    if (Date.now() > this.keysUntil || (!this.keys.has(kid) && Date.now() - this.lastFetch > 60_000)) {
      this.fetching ??= this.fetchKeys().finally(() => (this.fetching = null));
      await this.fetching;
    }
    const key = this.keys.get(kid);
    if (!key) throw new Error('unknown signing key');
    return key;
  }

  private async fetchKeys(): Promise<void> {
    this.lastFetch = Date.now();
    const res = await fetch(this.jwksUrl, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`could not fetch Google keys (${res.status})`);
    const body = (await res.json()) as { keys?: (JsonWebKeyInput['key'] & { kid?: string; kty?: string })[] };
    const keys = new Map<string, KeyObject>();
    for (const jwk of body.keys ?? []) if (jwk.kid && jwk.kty === 'RSA') keys.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' }));
    this.keys = keys;
    const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1] ?? 3600);
    this.keysUntil = Date.now() + Math.max(60, maxAge) * 1000;
  }
}

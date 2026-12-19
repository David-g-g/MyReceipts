import { Injectable, signal } from '@angular/core';

interface AppConfig {
  authDomain: string;
  clientId: string;
}

interface Tokens {
  access: string;
  refresh?: string;
  /** epoch ms */
  expires: number;
  email?: string;
}

const TOKENS_KEY = 'receipts.tokens';
const PKCE_KEY = 'receipts.pkce';

/** Cognito hosted-UI login (authorization code + PKCE), tokens kept in localStorage. */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private config?: AppConfig;
  private tokens: Tokens | null = null;

  readonly email = signal<string | null>(null);
  readonly available = signal(false);
  readonly signedIn = signal(false);

  private get redirectUri() {
    return `${location.origin}/`;
  }

  async init() {
    const res = await fetch('/config.json').catch(() => undefined);
    // Running without a deployed backend (e.g. plain `ng serve`)
    if (!res?.ok || !res.headers.get('content-type')?.includes('json')) return;
    this.config = await res.json();
    this.available.set(true);

    const params = new URLSearchParams(location.search);
    const code = params.get('code');
    if (code) {
      const pkce = readJson<{ verifier: string; state: string; path?: string }>(sessionStorage, PKCE_KEY);
      history.replaceState(null, '', pkce?.path ?? '/');
      sessionStorage.removeItem(PKCE_KEY);
      if (pkce && pkce.state === params.get('state')) {
        await this.requestTokens({
          grant_type: 'authorization_code',
          code,
          redirect_uri: this.redirectUri,
          code_verifier: pkce.verifier,
        });
      }
    } else {
      this.setTokens(readJson<Tokens>(localStorage, TOKENS_KEY));
    }
  }

  async login() {
    if (!this.config) return;
    const verifier = randomString(48);
    const state = randomString(16);
    sessionStorage.setItem(PKCE_KEY, JSON.stringify({ verifier, state, path: location.pathname + location.search }));
    const challenge = base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const url = new URL(`${this.config.authDomain}/oauth2/authorize`);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: this.config.clientId,
      redirect_uri: this.redirectUri,
      scope: 'openid email',
      code_challenge_method: 'S256',
      code_challenge: challenge,
      state,
    }).toString();
    location.assign(url);
  }

  logout() {
    this.setTokens(null);
    if (!this.config) return;
    const url = new URL(`${this.config.authDomain}/logout`);
    url.search = new URLSearchParams({ client_id: this.config.clientId, logout_uri: this.redirectUri }).toString();
    location.assign(url);
  }

  /** A valid access token, refreshing it if needed; null when signed out. */
  async accessToken(): Promise<string | null> {
    if (!this.tokens) return null;
    if (Date.now() < this.tokens.expires - 60_000) return this.tokens.access;
    if (this.tokens.refresh && (await this.requestTokens({ grant_type: 'refresh_token', refresh_token: this.tokens.refresh }))) {
      return this.tokens.access;
    }
    this.setTokens(null);
    return null;
  }

  /** Calls the API as the signed-in user; sends you to sign in (and returns null) when there's no valid session. */
  async api(method: string, url: string, body?: unknown): Promise<Response | null> {
    const token = await this.accessToken();
    if (!token) {
      await this.login();
      return null;
    }
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) await this.login();
    return res;
  }

  private async requestTokens(body: Record<string, string>) {
    const res = await fetch(`${this.config!.authDomain}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.config!.clientId, ...body }),
    });
    if (!res.ok) return false;
    const t = await res.json();
    this.setTokens({
      access: t.access_token,
      // Refreshing doesn't return a new refresh token
      refresh: t.refresh_token ?? this.tokens?.refresh,
      expires: Date.now() + t.expires_in * 1000,
      email: t.id_token ? JSON.parse(atob(t.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).email : this.tokens?.email,
    });
    return true;
  }

  private setTokens(tokens: Tokens | null) {
    this.tokens = tokens;
    this.email.set(tokens?.email ?? null);
    this.signedIn.set(!!tokens);
    try {
      if (tokens) localStorage.setItem(TOKENS_KEY, JSON.stringify(tokens));
      else localStorage.removeItem(TOKENS_KEY);
    } catch {
      // Storage blocked: stay signed in for this page load only
    }
  }
}

function readJson<T>(storage: Storage, key: string): T | null {
  try {
    return JSON.parse(storage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function randomString(bytes: number) {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)).buffer);
}

function base64url(buffer: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

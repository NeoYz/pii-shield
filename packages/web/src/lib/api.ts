import { getActiveProjectId } from './project';
import { clearAuth, getAccessToken, getAuth, saveAuth } from './auth';

const SETTINGS_KEY = 'pii-shield.settings';

export interface ApiSettings {
  baseUrl: string;
  apiKey: string;
}

const DEFAULTS: ApiSettings = {
  baseUrl: 'http://localhost:8000',
  apiKey: '',
};

export function getSettings(): ApiSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULTS;
    return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<ApiSettings>) };
  } catch {
    return DEFAULTS;
  }
}

export function saveSettings(settings: ApiSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  retried?: boolean;
}

let refreshPromise: Promise<boolean> | null = null;

/** Rotate the refresh token once; concurrent callers share the same promise. */
export async function refreshSession(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      const auth = getAuth();
      const { baseUrl } = getSettings();
      // The refresh token normally lives in an HttpOnly cookie, which JS
      // cannot see: always attempt the call and keep the legacy body token
      // only for older clients.
      try {
        const response = await fetch(
          `${baseUrl.replace(/\/$/, '')}/auth/refresh`,
          {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(
              auth?.refreshToken ? { refreshToken: auth.refreshToken } : {},
            ),
          },
        );
        if (!response.ok) {
          clearAuth();
          return false;
        }
        const data = (await response.json()) as {
          accessToken: string;
          refreshToken: string;
          expiresIn: number;
        };
        saveAuth({ accessToken: data.accessToken, expiresIn: data.expiresIn });
        return true;
      } catch {
        return false;
      }
    })().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

export async function api<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const { baseUrl, apiKey } = getSettings();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...options.headers,
  };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const projectId = getActiveProjectId();
  if (projectId) headers['X-Project-Id'] = projectId;
  const accessToken = getAccessToken();
  if (accessToken) {
    headers['Authorization'] = `Bearer ${accessToken}`;
  } else if (apiKey) {
    // Compact JWTs (OIDC access tokens) go as a bearer token; opaque API keys
    // use the X-API-Key header.
    if (apiKey.split('.').length === 3)
      headers['Authorization'] = `Bearer ${apiKey}`;
    else headers['X-API-Key'] = apiKey;
  }

  const response = await fetch(`${baseUrl.replace(/\/$/, '')}${path}`, {
    method: options.method ?? 'GET',
    credentials: 'include',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
  });

  if (
    response.status === 401 &&
    !options.retried &&
    !path.startsWith('/auth/')
  ) {
    const refreshed = await refreshSession();
    if (refreshed) return api<T>(path, { ...options, retried: true });
  }

  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const payload = await response.json();
      if (payload?.message) {
        detail = Array.isArray(payload.message)
          ? payload.message.join(', ')
          : payload.message;
      } else if (payload?.error) {
        detail = payload.error;
      }
    } catch {
      /* keep status text */
    }
    throw new ApiError(detail, response.status);
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** Format a byte-independent error for display. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

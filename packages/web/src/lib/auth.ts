export interface StoredAuth {
  accessToken: string;
  /** Legacy field; the refresh token now lives in an httpOnly cookie. */
  refreshToken?: string;
  expiresIn: number;
}

const STORAGE_KEY = 'pii-shield.auth';

export function getAuth(): StoredAuth | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredAuth) : null;
  } catch {
    return null;
  }
}

export function saveAuth(auth: StoredAuth): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(auth));
}

export function clearAuth(): void {
  localStorage.removeItem(STORAGE_KEY);
}

export function getAccessToken(): string | null {
  return getAuth()?.accessToken ?? null;
}

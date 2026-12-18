/**
 * SPTech API Client
 * Uses safe storage wrappers (localStorage -> sessionStorage -> in-memory fallback)
 * so restricted browsers / WebViews / Incognito modes never throw SecurityError.
 */

export const API_BASE = (import.meta.env.VITE_API_BASE as string) || '/api';

const memoryStorage = new Map<string, string>();

function safeStorageGet(key: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const val = window.localStorage.getItem(key);
      if (val !== null) {
        memoryStorage.set(key, val);
        return val;
      }
    }
  } catch {
    // localStorage blocked by browser security policy
  }

  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const val = window.sessionStorage.getItem(key);
      if (val !== null) {
        memoryStorage.set(key, val);
        return val;
      }
    }
  } catch {
    // sessionStorage blocked by browser security policy
  }

  return memoryStorage.get(key) ?? null;
}

function safeStorageSet(key: string, value: string): void {
  memoryStorage.set(key, value);

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
      return;
    }
  } catch {
    // Fallback to sessionStorage / memory
  }

  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(key, value);
    }
  } catch {
    // Kept safely in memoryStorage
  }
}

function safeStorageRemove(key: string): void {
  memoryStorage.delete(key);

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access restriction
  }

  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access restriction
  }
}

export function getStoredToken(): string | null {
  return safeStorageGet('sptech_token');
}

export function setStoredToken(token: string) {
  safeStorageSet('sptech_token', token);
}

export function removeStoredToken() {
  safeStorageRemove('sptech_token');
  safeStorageRemove('sptech_user');
}

export function getStoredUser() {
  const u = safeStorageGet('sptech_user');
  if (!u) return null;
  try {
    return JSON.parse(u);
  } catch {
    return null;
  }
}

export function setStoredUser(user: any) {
  safeStorageSet('sptech_user', JSON.stringify(user));
}

export async function apiRequest(endpoint: string, options: RequestInit = {}) {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> || {}),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(`${API_BASE}${endpoint}`, {
    cache: 'no-store',
    ...options,
    headers,
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.message || `Request failed with status ${response.status}`);
  }

  return data;
}

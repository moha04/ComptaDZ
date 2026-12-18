const RAW_BASE_URL = (
  (import.meta as any).env?.VITE_API_BASE_URL || ''
)
  .trim()
  .replace(/\/+$/, '');

const AUTH_TOKEN_KEY = 'comptadz_auth_token';
const SESSION_USER_KEY = 'comptadz_session_user';

let activeDossierId = 'dossier_primary';
let unauthorizedHandler: (() => void) | null = null;

export function apiUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return RAW_BASE_URL ? `${RAW_BASE_URL}${cleanPath}` : cleanPath;
}

export function getAuthToken(): string {
  try {
    return sessionStorage.getItem(AUTH_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setAuthToken(token: string): void {
  try {
    if (token) sessionStorage.setItem(AUTH_TOKEN_KEY, token);
  } catch {
    // Ignore sessionStorage error
  }
}

export function clearAuthToken(): void {
  try {
    sessionStorage.removeItem(AUTH_TOKEN_KEY);
    sessionStorage.removeItem(SESSION_USER_KEY);
  } catch {
    // Ignore sessionStorage error
  }
}

export function setActiveDossierId(dossierId: string): void {
  activeDossierId = (dossierId || 'dossier_primary').trim() || 'dossier_primary';
}

export function registerUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export async function apiFetch(
  pathOrUrl: string,
  init: RequestInit = {}
): Promise<Response> {
  const targetUrl =
    pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')
      ? pathOrUrl
      : apiUrl(pathOrUrl);

  const mergedHeaders = new Headers(init.headers || {});
  const token = getAuthToken();
  if (token && !mergedHeaders.has('Authorization')) {
    mergedHeaders.set('Authorization', `Bearer ${token}`);
  }
  if (activeDossierId && !mergedHeaders.has('X-Dossier-Id')) {
    mergedHeaders.set('X-Dossier-Id', activeDossierId);
  }

  const response = await fetch(targetUrl, {
    ...init,
    headers: mergedHeaders,
  });

  if (response.status === 401 && !targetUrl.includes('/api/auth/login')) {
    clearAuthToken();
    if (unauthorizedHandler) {
      unauthorizedHandler();
    }
  }

  return response;
}

export async function fetchAuthenticatedBlobUrl(pathOrUrl: string): Promise<{
  blobUrl: string;
  mimeType: string;
  revoke: () => void;
}> {
  const response = await apiFetch(pathOrUrl);
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error || `Erreur chargement fichier (${response.status})`);
  }
  const blob = await response.blob();
  const blobUrl = URL.createObjectURL(blob);
  return {
    blobUrl,
    mimeType: blob.type || response.headers.get('Content-Type') || 'application/octet-stream',
    revoke: () => URL.revokeObjectURL(blobUrl),
  };
}

export async function downloadAuthenticatedFile(
  pathOrUrl: string,
  fileName: string
): Promise<void> {
  const { blobUrl, revoke } = await fetchAuthenticatedBlobUrl(pathOrUrl);
  try {
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = fileName || 'document';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    window.setTimeout(revoke, 1500);
  }
}

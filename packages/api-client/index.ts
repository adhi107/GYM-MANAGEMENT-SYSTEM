import type {Credentials, Session} from '@formline/shared-types';

export const workspaceCodePattern = /^[a-zA-Z0-9_-]{1,80}$/;

export const publicGymPath = (code: string) => '/public/' + encodeURIComponent(code);

export const checkoutRequestId = () => globalThis.crypto?.randomUUID?.() ??
  [Date.now(), Math.random(), Math.random()].map(value => value.toString(36).replace('.', '')).join('-');

export class ApiError extends Error {
  constructor(public status: number, message: string, public requestId?: string) {
    super(message);
    this.name = 'ApiError';
  }
}

export function makeApi(
  base: string,
  channel: 'web' | 'native',
  readSession: () => Session | null,
  saveSession: (session: Session | null) => void | Promise<void>,
) {
  let pendingRefresh: Promise<Session | null> | null = null;
  async function send(path: string, options: RequestInit) {
    const headers = new Headers(options.headers);
    headers.set('X-Formline-Client', channel);
    if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    const session = readSession();
    if (session) headers.set('Authorization', 'Bearer ' + session.access_token);
    try {
      return await fetch(base + path, {...options, headers, credentials: channel === 'web' ? 'include' : 'omit'});
    } catch (cause) {
      if (options.signal?.aborted) throw cause;
      throw new ApiError(0, 'Could not connect to the gym server. Check your connection and try again.');
    }
  }

  async function failure(response: Response): Promise<never> {
    const payload = await response.json().catch(() => ({}));
    const fieldError = payload.errors?.[0];
    const message = fieldError ? fieldError.field.replace(/^body\./, '').replaceAll('_', ' ') + ' — ' + fieldError.message : payload.detail;
    const offline = [502,503,504].includes(response.status);
    throw new ApiError(response.status, message || (offline ? 'The gym server is currently unavailable. Try again shortly.' :
      'The service could not complete this request.'), payload.request_id);
  }

  async function refreshSession(refreshToken?: string) {
    if (!pendingRefresh) {
      pendingRefresh = (async () => {
        const previous = readSession();
        const token = refreshToken ?? previous?.refresh_token;
        const response = await send('/auth/refresh', {method: 'POST', body: token ? JSON.stringify({refresh_token: token}) : undefined});
        if (readSession() !== previous) return readSession();
        if (response.status === 401 || response.status === 403) {
          await saveSession(null);
          return null;
        }
        if (!response.ok) return failure(response);
        const result = await response.json() as Session;
        await saveSession(result);
        return result;
      })().finally(() => { pendingRefresh = null; });
    }
    return pendingRefresh;
  }

  async function request<T>(path: string, options: RequestInit = {}, format: 'json' | 'blob' = 'json'): Promise<T> {
    let response = await send(path, options);
    if (response.status === 401 && readSession()?.access_token && path !== '/auth/login') {
      if (await refreshSession()) response = await send(path, options);
    }
    if (!response.ok) return failure(response);
    if (response.status === 204) return undefined as T;
    return (format === 'blob' ? await response.blob() : await response.json()) as T;
  }

  async function login(credentials: Credentials) {
    const result = await request<Session>('/auth/login', {method: 'POST', body: JSON.stringify(credentials)});
    await saveSession(result);
    return result;
  }

  return {
    login, refreshSession,
    logout: async () => { await request('/auth/logout', {method: 'POST'}); await saveSession(null); },
    get: <T>(path: string) => request<T>(path),
    post: <T>(path: string, data?: unknown) => request<T>(path, {method: 'POST', body: data === undefined ? undefined : JSON.stringify(data)}),
    patch: <T>(path: string, data: unknown) => request<T>(path, {method: 'PATCH', body: JSON.stringify(data)}),
    put: <T>(path: string, data: unknown) => request<T>(path, {method: 'PUT', body: JSON.stringify(data)}),
    upload: <T>(path: string, file: Blob, method: 'PUT' | 'POST' = 'PUT') => request<T>(path, {
      method, body: file, headers: {'Content-Type': file.type || 'application/octet-stream'},
    }),
    delete: (path: string) => request<void>(path, {method: 'DELETE'}),
    blob: (path: string) => request<Blob>(path, {}, 'blob'),
  };
}


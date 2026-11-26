import { AddressInfo } from 'net';
import { Server } from 'http';
import app from '../src/app';

let server: Server | null = null;
let base = '';

export async function startApi(): Promise<void> {
  if (server) return;
  await new Promise<void>(resolve => {
    server = app.listen(0, () => resolve());
  });
  base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

export async function stopApi(): Promise<void> {
  await new Promise<void>(resolve => (server ? server.close(() => resolve()) : resolve()));
  server = null;
}

export interface ApiResponse<T = any> { status: number; body: T }

export async function api<T = any>(method: string, path: string, opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<ApiResponse<T>> {
  const res = await fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      ...opts.headers
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
  });
  return { status: res.status, body: (await res.json()) as T };
}

let counter = 0;
export function uniqueEmail(prefix = 'user'): string {
  return `${prefix}-${Date.now()}-${++counter}@example.com`;
}

export async function signUp(name = 'Ada Lovelace'): Promise<{ token: string; email: string; id: string }> {
  const email = uniqueEmail();
  const res = await api('POST', '/api/auth/register', { body: { name, email, password: 'correct-horse' } });
  if (res.status !== 201) throw new Error(`sign-up failed: ${JSON.stringify(res.body)}`);
  return { token: res.body.token, email, id: res.body.user.id };
}

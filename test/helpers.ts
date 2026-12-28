import { env, exports } from 'cloudflare:workers';
import { localDay, nowSec } from '../src/domain/time';

export const ORIGIN = 'https://app.test';
export const CODES = { teacher: 'teach-123', gate: 'gate-1234', admin: 'admin-123' };
export const db = (env as unknown as { DB: D1Database }).DB;
export const TZ = 'Asia/Bahrain';
const worker = (exports as unknown as { default: { fetch(r: Request): Promise<Response> } }).default;

export async function api<T = any>(method: string, path: string, body?: unknown, cookie?: string, origin = ORIGIN) {
  const headers: Record<string, string> = { Origin: origin, 'CF-Connecting-IP': '203.0.113.7' };
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await worker.fetch(new Request(ORIGIN + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
  const json = (await res.json().catch(() => null)) as T;
  return { status: res.status, json, cookie: res.headers.get('Set-Cookie')?.split(';')[0] ?? '' };
}

export async function reset() {
  for (const t of ['settings', 'students', 'staff', 'requests', 'request_students', 'rate']) await db.prepare(`DELETE FROM ${t}`).run();
}

/** يهيئ المدرسة؛ close_at = 24:00 حتى لا تتأثر الاختبارات بساعة تشغيلها */
export async function setupSchool(opts: { open?: boolean } & Record<string, unknown> = {}) {
  await reset();
  const { open = true, ...cols } = opts;
  const r = await api('POST', '/api/setup', { setupCode: 'test-setup-code', school: 'مدرسة تجريبية', point: 'البوابة', closeAt: '12:00', timezone: TZ, codes: CODES });
  if (r.status !== 200) throw new Error('setup failed ' + r.status + ' ' + JSON.stringify(r.json));
  await setSettings({ close_at: '24:00', service_day: open ? localDay(nowSec(), TZ) : null, ...cols });
}

export async function setSettings(cols: Record<string, unknown>) {
  const keys = Object.keys(cols);
  await db.prepare(`UPDATE settings SET ${keys.map((k) => k + ' = ?').join(', ')} WHERE id = 1`).bind(...keys.map((k) => cols[k])).run();
}

export async function login(role: keyof typeof CODES, name?: string): Promise<string> {
  const r = await api('POST', '/api/login', { role, code: CODES[role] });
  if (r.status !== 200) throw new Error('login failed ' + r.status);
  if (!name) return r.cookie;
  let row = await db.prepare('SELECT id FROM staff WHERE name = ?').bind(name).first<{ id: number }>();
  row ??= await db.prepare('INSERT INTO staff (name) VALUES (?) RETURNING id').bind(name).first<{ id: number }>();
  return (await api('POST', '/api/session/name', { staffId: row!.id }, r.cookie)).cookie;
}

export async function seedStudents(rows: [name: string, cls: string][]): Promise<number[]> {
  const admin = await login('admin');
  await api('POST', '/api/admin/students', { rows: rows.map(([name, cls]) => ({ name, class: cls })), mode: 'append', first: false }, admin);
  const all = await db.prepare('SELECT id FROM students ORDER BY id').all<{ id: number }>();
  return all.results.slice(-rows.length).map((r) => r.id);
}

export const parentRequest = (studentIds: number[], extra: Record<string, unknown> = {}) =>
  api('POST', '/api/request', { name: 'أبو أحمد', phone: '33123456', studentIds, ...extra });

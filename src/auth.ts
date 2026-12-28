import { type Ctx, HttpError } from './http';
import type { Env } from './env';
import { getSettings, type Settings } from './store/settings';

export type Role = 'teacher' | 'gate' | 'admin';
export const ROLES: Role[] = ['teacher', 'gate', 'admin'];
export interface Session {
  role: Role;
  staffId: number | null;
  name: string;
  settings: Settings;
}

const enc = new TextEncoder();
const COOKIE = 'sp';
const MAX_AGE = 180 * 86400;

export async function hmac(key: string, msg: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function safeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
  return diff === 0;
}

const b64 = (s: string) => btoa(String.fromCharCode(...enc.encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));

export async function sessionCookie(s: Settings, role: Role, now: number, staff?: { id: number; name: string }): Promise<string> {
  const data = b64(JSON.stringify({ r: role, e: s[`epoch_${role}`], x: now + MAX_AGE, s: staff?.id, n: staff?.name }));
  return `${COOKIE}=${data}.${await hmac(s.session_key, data)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${MAX_AGE}`;
}

export const clearCookie = `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

/** يتحقق من الجلسة وأن دورها ضمن المسموح. 401 بلا جلسة صالحة، 403 لدور آخر */
export async function requireRole(c: Ctx, ...roles: Role[]): Promise<Session> {
  const token = /(?:^|;\s*)sp=([A-Za-z0-9_-]+)\.([0-9a-f]+)/.exec(c.req.headers.get('Cookie') ?? '');
  const s = token && (await getSettings(c.env));
  if (!token || !s || !safeEqual(token[2]!, await hmac(s.session_key, token[1]!))) throw new HttpError(401, 'login');
  const d = JSON.parse(unb64(token[1]!)) as { r: Role; e: number; x: number; s?: number; n?: string };
  if (d.x < c.now || !ROLES.includes(d.r) || d.e !== s[`epoch_${d.r}`]) throw new HttpError(401, 'login');
  if (!roles.includes(d.r)) throw new HttpError(403, 'role');
  return { role: d.r, staffId: d.s ?? null, name: d.n ?? (d.r === 'admin' ? 'الإدارة' : ''), settings: s };
}

/** عنوان IPv6 يُختصر إلى /64 فلا يُتجاوز الحد بتبديل العنوان داخل الشبكة الواحدة */
function network(ip: string): string {
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::') as [string, string?];
  const a = head ? head.split(':') : [];
  const b = tail ? tail.split(':') : [];
  const all = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return all.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(':');
}

export const clientKey = (c: Ctx) => hmac('pickup-rate', network(c.req.headers.get('CF-Connecting-IP') ?? 'local'));

/** يلغي محاولة سُجلت ثم تبين أنها صحيحة */
export async function rateRefund(env: Env, bucket: string, who: string, windowSec: number, now: number): Promise<void> {
  await env.DB.prepare('UPDATE rate SET hits = hits - 1 WHERE bucket = ? AND who = ? AND win = ?').bind(bucket, who, now - (now % windowSec)).run();
}

export async function rateCount(env: Env, bucket: string, who: string, windowSec: number, now: number): Promise<number> {
  const row = await env.DB.prepare('SELECT hits FROM rate WHERE bucket = ? AND who = ? AND win = ?')
    .bind(bucket, who, now - (now % windowSec)).first<{ hits: number }>();
  return row?.hits ?? 0;
}

/** يسجل المحاولة ويعيد true ما دامت ضمن الحد */
export async function rateHit(env: Env, bucket: string, who: string, limit: number, windowSec: number, now: number): Promise<boolean> {
  const row = await env.DB.prepare(
    'INSERT INTO rate (bucket, who, win, hits) VALUES (?,?,?,1) ON CONFLICT (bucket, who, win) DO UPDATE SET hits = hits + 1 RETURNING hits',
  ).bind(bucket, who, now - (now % windowSec)).first<{ hits: number }>();
  return (row?.hits ?? 1) <= limit;
}

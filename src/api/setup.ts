import { clearCookie, clientKey, hmac, rateCount, rateHit, requireRole, type Role, ROLES, safeEqual, sessionCookie } from '../auth';
import { collapse } from '../domain/arabic';
import { isOpen } from '../domain/rules';
import { type Ctx, HttpError, readBody, Reply, type Route } from '../http';
import { getSettings, type Settings } from '../store/settings';

export const MIN_CODE = 6;
export const validTime = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
export function validTz(v: unknown): v is string {
  try {
    return typeof v === 'string' && !!new Intl.DateTimeFormat('en', { timeZone: v });
  } catch {
    return false;
  }
}
export function text(v: unknown, field: string, max = 120): string {
  const s = collapse(v);
  if (!s || s.length > max) throw new HttpError(400, field);
  return s;
}

async function state({ env, now }: Ctx) {
  const s = await getSettings(env);
  if (!s) return { setup: false };
  return { setup: true, school: s.school_name, point: s.pickup_point, open: isOpen(s, now), geo: s.geo_mode !== 'off', delayMin: s.geo_delay_min };
}

async function setup(c: Ctx) {
  const who = await clientKey(c);
  if ((await rateCount(c.env, 'setup', who, 600, c.now)) >= 10) throw new HttpError(429, 'rate');
  if (await getSettings(c.env)) throw new HttpError(409, 'done');
  const b = await readBody(c);
  const expected = c.env.SETUP_CODE ?? '';
  if (expected.length < 8 || expected === 'change-me-before-use') throw new HttpError(503, 'setup_code_unset');
  if (!safeEqual(String(b.setupCode ?? ''), expected)) {
    await rateHit(c.env, 'setup', who, 10, 600, c.now);
    throw new HttpError(403, 'setup_code');
  }
  const codes = (b.codes ?? {}) as Record<Role, unknown>;
  const list = ROLES.map((r) => String(codes[r] ?? '').trim());
  if (list.some((x) => x.length < MIN_CODE) || new Set(list).size !== 3) throw new HttpError(400, 'codes');
  if (!validTime(b.closeAt)) throw new HttpError(400, 'close_at');
  if (!validTz(b.timezone)) throw new HttpError(400, 'timezone');
  const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) => x.toString(16).padStart(2, '0')).join('');
  const hashed = await Promise.all(list.map((x) => hmac(key, x)));
  const r = await c.env.DB.prepare(
    `INSERT OR IGNORE INTO settings (id, school_name, pickup_point, close_at, timezone, code_teacher, code_gate, code_admin, session_key)
     VALUES (1,?,?,?,?,?,?,?,?)`,
  ).bind(text(b.school, 'school'), text(b.point, 'point'), b.closeAt, b.timezone, ...hashed, key).run();
  if (!r.meta.changes) throw new HttpError(409, 'done');
  return { ok: true };
}

async function login(c: Ctx) {
  const b = await readBody(c);
  const role = b.role as Role;
  if (!ROLES.includes(role)) throw new HttpError(400, 'role');
  const s: Settings | null = await getSettings(c.env);
  if (!s) throw new HttpError(409, 'setup');
  const who = await clientKey(c);
  if ((await rateCount(c.env, 'login', who, 600, c.now)) >= 10) throw new HttpError(429, 'rate');
  if (!safeEqual(await hmac(s.session_key, String(b.code ?? '').trim()), s[`code_${role}`])) {
    await rateHit(c.env, 'login', who, 10, 600, c.now);
    throw new HttpError(403, 'code');
  }
  return new Reply({ ok: true, role }, { 'Set-Cookie': await sessionCookie(s, role, c.now) });
}

async function me(c: Ctx) {
  const s = await requireRole(c, ...ROLES);
  return { role: s.role, staffId: s.staffId, name: s.name, school: s.settings.school_name };
}

async function staffNames(c: Ctx) {
  await requireRole(c, ...ROLES);
  return { staff: (await c.env.DB.prepare('SELECT id, name FROM staff ORDER BY name').all()).results };
}

async function chooseName(c: Ctx) {
  const s = await requireRole(c, ...ROLES);
  const b = await readBody(c);
  const staff = await c.env.DB.prepare('SELECT id, name FROM staff WHERE id = ?').bind(Number(b.staffId) || 0).first<{ id: number; name: string }>();
  if (!staff) throw new HttpError(404, 'staff');
  return new Reply({ ok: true, name: staff.name }, { 'Set-Cookie': await sessionCookie(s.settings, s.role, c.now, staff) });
}

export const setupRoutes: Route[] = [
  ['GET', /^\/api\/state$/, state],
  ['POST', /^\/api\/setup$/, setup],
  ['POST', /^\/api\/login$/, login],
  ['POST', /^\/api\/logout$/, async () => new Reply({ ok: true }, { 'Set-Cookie': clearCookie })],
  ['GET', /^\/api\/me$/, me],
  ['GET', /^\/api\/staff-names$/, staffNames],
  ['POST', /^\/api\/session\/name$/, chooseName],
];

import { clientKey, rateHit, rateRefund } from '../auth';
import { normalizeName } from '../domain/arabic';
import { evaluateGeo, isOpen } from '../domain/rules';
import { localHM } from '../domain/time';
import { type Ctx, HttpError, readBody, type Route } from '../http';
import { createRequest, settleAutoHanded } from '../store/requests';
import { getSettings, type Settings } from '../store/settings';

const SELF = 'ولي الأمر (تأكيد ذاتي)';

async function ready(c: Ctx): Promise<Settings> {
  const s = await getSettings(c.env);
  if (!s) throw new HttpError(409, 'setup');
  return s;
}

interface Pupil { id: number; name: string; class: string; norm: string }
let roster: { key: string; rows: Pupil[] } | null = null;

/** قراءة قائمة الطلبة مع كل بحث تستهلك حصة القاعدة؛ تبقى في الذاكرة حتى تتغير */
async function pupils(c: Ctx, s: Settings): Promise<Pupil[]> {
  const key = `${s.session_key}:${s.roster_rev}`;
  if (roster?.key !== key) {
    const r = await c.env.DB.prepare('SELECT id, name, class_name AS class, norm FROM students').all<Pupil>();
    roster = { key, rows: r.results.map((x) => ({ ...x, norm: x.norm.toLowerCase() })) };
  }
  return roster.rows;
}

async function search(c: Ctx) {
  const s = await ready(c);
  if (!isOpen(s, c.now)) throw new HttpError(403, 'closed');
  const q = normalizeName(String((await readBody(c)).q ?? '')).slice(0, 60);
  if (q.length < 3 || /[0-9٠-٩۰-۹]/.test(q)) return { students: [] };
  const who = await clientKey(c);
  // حدود واسعة: كثير من أولياء الأمور يشتركون في عنوان شبكة واحد
  if (!(await rateHit(c.env, 'search', who, 240, 60, c.now)) || !(await rateHit(c.env, 'search-day', who, 3000, 86400, c.now))) {
    throw new HttpError(429, 'rate');
  }
  const tokens = q.toLowerCase().split(' ').slice(0, 4);
  const hits = (await pupils(c, s)).filter((x) => tokens.every((t) => x.norm.includes(t)));
  const rank = (n: string) => (n.startsWith(q.toLowerCase()) ? 0 : n.includes(q.toLowerCase()) ? 1 : 2);
  return {
    students: hits.sort((a, b) => rank(a.norm) - rank(b.norm) || a.name.localeCompare(b.name, 'ar')).slice(0, 8)
      .map(({ id, name, class: cls }) => ({ id, name, class: cls })),
  };
}

async function submit(c: Ctx) {
  const s = await ready(c);
  // تُحتسب الطلبات المقبولة وحدها، بنافذة قصيرة: أولياء أمور كثيرون قد يشتركون في عنوان واحد
  const who = await clientKey(c);
  if (!(await rateHit(c.env, 'submit', who, 400, 600, c.now)) || !(await rateHit(c.env, 'submit-day', who, 1500, 86400, c.now))) {
    throw new HttpError(429, 'rate');
  }
  try {
    return await createRequest(c.env, s, await readBody(c), c.now);
  } catch (e) {
    await rateRefund(c.env, 'submit', who, 600, c.now);
    await rateRefund(c.env, 'submit-day', who, 86400, c.now);
    throw e;
  }
}

interface Req { id: number; code: string; point: string; created_at: number; visible_at: number; cancelled_at: number | null }

async function findRequest(c: Ctx): Promise<Req> {
  const r = await c.env.DB.prepare('SELECT id, code, point, created_at, visible_at, cancelled_at FROM requests WHERE token = ?')
    .bind(c.params[0]).first<Req>();
  if (!r) throw new HttpError(404, 'not_found');
  return r;
}

async function track(c: Ctx) {
  const s = await ready(c);
  await settleAutoHanded(c.env, s, c.now);
  const req = await findRequest(c);
  const rows = (await c.env.DB.prepare('SELECT id, student_name, status, out_at, out_by FROM request_students WHERE request_id = ? ORDER BY id')
    .bind(req.id).all<{ id: number; student_name: string; status: string; out_at: number | null; out_by: string | null }>()).results;
  const cancelled = req.cancelled_at !== null;
  const done = cancelled || rows.every((x) => x.status === 'handed' || x.status === 'cancelled');
  return {
    school: s.school_name,
    code: req.code,
    point: req.point,
    createdAt: localHM(req.created_at, s.timezone),
    delayLeft: Math.max(0, req.visible_at - c.now),
    cancelled,
    // ينتظر المعلم: نصف دقيقة تكفي. خرج أحدهم: أسرع ليظهر زر التأكيد
    next: done ? null : !isOpen(s, c.now) ? 60 : rows.some((x) => x.status === 'out') ? 15 : 30,
    students: rows.map((x) => ({
      rsid: x.id, name: x.student_name, status: x.status,
      outAt: x.out_at ? localHM(x.out_at, s.timezone) : null, outBy: x.out_by,
      canConfirm: x.status === 'out' && !cancelled,
    })),
  };
}

async function confirm(c: Ctx) {
  const req = await findRequest(c);
  const rsid = Number((await readBody(c)).rsid) || 0;
  const r = await c.env.DB.prepare("UPDATE request_students SET status = 'handed', handed_at = ?, handed_by = ? WHERE id = ? AND request_id = ? AND status = 'out'")
    .bind(c.now, SELF, rsid, req.id).run();
  if (!r.meta.changes) throw new HttpError(409, 'state');
  return { ok: true };
}

async function arrived(c: Ctx) {
  const s = await ready(c);
  const req = await findRequest(c);
  const body = await readBody(c);
  if (req.cancelled_at !== null || req.visible_at <= c.now) return { released: false };
  const geo = evaluateGeo({ ...s, geo_mode: s.geo_mode === 'off' ? 'off' : 'soft' }, body.pos);
  if (geo.status !== 'inside') return { released: false, geo: geo.status };
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE requests SET visible_at = ?1, released_at = ?1, geo_status = ?2, geo_distance_m = ?3, geo_accuracy_m = ?4 WHERE id = ?5')
      .bind(c.now, 'inside', geo.distance, geo.accuracy, req.id),
    c.env.DB.prepare('UPDATE request_students SET visible_at = ? WHERE request_id = ?').bind(c.now, req.id),
  ]);
  return { released: true };
}

export const publicRoutes: Route[] = [
  ['POST', /^\/api\/search$/, search],
  ['POST', /^\/api\/request$/, submit],
  ['GET', /^\/api\/track\/([a-z2-9]{12})$/, track],
  ['POST', /^\/api\/track\/([a-z2-9]{12})\/confirm$/, confirm],
  ['POST', /^\/api\/track\/([a-z2-9]{12})\/arrived$/, arrived],
];

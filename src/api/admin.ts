import { hmac, requireRole, type Role, ROLES } from '../auth';
import { collapse, normalizeName } from '../domain/arabic';
import { localDay, localHM } from '../domain/time';
import { type Ctx, HttpError, readBody, type Route } from '../http';
import { settleAutoHanded } from '../store/requests';
import { MIN_CODE, text, validTime, validTz } from './setup';

const RANGES = { peak_minutes: [1, 30], geo_radius_m: [50, 20000], geo_delay_min: [0, 60], geo_max_acc_m: [20, 1000] } as const;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const like = (s: string) => `%${s.replace(/[\\%_]/g, '\\$&')}%`;

async function getAdminSettings(c: Ctx) {
  const { settings: s } = await requireRole(c, 'admin');
  const { code_teacher, code_gate, code_admin, epoch_teacher, epoch_gate, epoch_admin, session_key, service_day, ...safe } = s as typeof s & { id?: number };
  return safe;
}

async function putSettings(c: Ctx) {
  await requireRole(c, 'admin');
  const b = await readBody(c);
  const int = (k: keyof typeof RANGES) => {
    const v = Number(b[k]);
    if (!Number.isInteger(v) || v < RANGES[k][0] || v > RANGES[k][1]) throw new HttpError(400, k);
    return v;
  };
  const mode = String(b.geo_mode);
  if (!['off', 'soft', 'strict'].includes(mode)) throw new HttpError(400, 'geo_mode');
  if (!validTime(b.close_at)) throw new HttpError(400, 'close_at');
  if (!validTz(b.timezone)) throw new HttpError(400, 'timezone');
  let lat: number | null = null;
  let lng: number | null = null;
  if (b.school_lat !== null && b.school_lat !== '' && b.school_lng !== null && b.school_lng !== '') {
    lat = Number(b.school_lat);
    lng = Number(b.school_lng);
    if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) throw new HttpError(400, 'coords');
  }
  await c.env.DB.prepare(
    `UPDATE settings SET school_name=?, pickup_point=?, close_at=?, timezone=?, peak_mode=?, peak_minutes=?, geo_mode=?, geo_radius_m=?, geo_delay_min=?, geo_max_acc_m=?, school_lat=?, school_lng=? WHERE id = 1`,
  ).bind(text(b.school_name, 'school_name'), text(b.pickup_point, 'pickup_point'), b.close_at, b.timezone, b.peak_mode ? 1 : 0,
    int('peak_minutes'), mode, int('geo_radius_m'), int('geo_delay_min'), int('geo_max_acc_m'), lat, lng).run();
  return { ok: true };
}

async function service(c: Ctx) {
  const { settings: s } = await requireRole(c, 'admin');
  const on = (await readBody(c)).on === true;
  if (on && localHM(c.now, s.timezone) >= s.close_at) throw new HttpError(409, 'after_close', { closeAt: s.close_at });
  await c.env.DB.prepare('UPDATE settings SET service_day = ? WHERE id = 1').bind(on ? localDay(c.now, s.timezone) : null).run();
  return { open: on };
}

async function putCode(c: Ctx) {
  const { settings: s } = await requireRole(c, 'admin');
  const b = await readBody(c);
  const role = b.role as Role;
  const code = String(b.code ?? '').trim();
  if (!ROLES.includes(role)) throw new HttpError(400, 'role');
  const hashed = await hmac(s.session_key, code);
  if (code.length < MIN_CODE || ROLES.some((r) => r !== role && s[`code_${r}`] === hashed)) throw new HttpError(400, 'codes');
  // رمز المدير الجديد يُخرج المدير نفسه أيضاً فيدخل به
  await c.env.DB.prepare(`UPDATE settings SET code_${role} = ?, epoch_${role} = epoch_${role} + 1 WHERE id = 1`).bind(hashed).run();
  return { ok: true };
}

async function importStudents(c: Ctx) {
  await requireRole(c, 'admin');
  const b = await readBody(c);
  const rows = b.rows;
  if (!Array.isArray(rows) || rows.length > 200) throw new HttpError(400, 'rows');
  const good: [string, string, string][] = [];
  for (const r of rows as { name?: unknown; class?: unknown }[]) {
    const name = collapse(r?.name).slice(0, 120);
    const cls = collapse(r?.class).slice(0, 40);
    if (name && cls) good.push([name, normalizeName(name), cls]);
  }
  const stmts = [];
  if (b.first === true && b.mode === 'replace') stmts.push(c.env.DB.prepare('DELETE FROM students'));
  // 100 معامل كحد أقصى للاستعلام الواحد ← 30 صفاً في كل إدراج
  for (let i = 0; i < good.length; i += 30) {
    const part = good.slice(i, i + 30);
    stmts.push(c.env.DB.prepare(`INSERT INTO students (name, norm, class_name) VALUES ${part.map(() => '(?,?,?)').join(',')}`).bind(...part.flat()));
  }
  if (stmts.length) await c.env.DB.batch(stmts);
  return { added: good.length, skipped: rows.length - good.length };
}

async function getStaff(c: Ctx) {
  await requireRole(c, 'admin');
  const r = await c.env.DB.prepare('SELECT name FROM staff ORDER BY name').all<{ name: string }>();
  const students = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM students').first<{ n: number }>();
  return { names: r.results.map((x) => x.name), students: students!.n };
}

async function putStaff(c: Ctx) {
  await requireRole(c, 'admin');
  const b = await readBody(c);
  if (!Array.isArray(b.names) || b.names.length > 500) throw new HttpError(400, 'names');
  const names = [...new Set(b.names.map((n) => collapse(n).slice(0, 80)).filter(Boolean))];
  // يُحتفظ بمعرّف من بقي اسمه حتى لا تنقطع جلسته
  const have = (await c.env.DB.prepare('SELECT name FROM staff').all<{ name: string }>()).results.map((x) => x.name);
  const gone = have.filter((n) => !names.includes(n));
  const fresh = names.filter((n) => !have.includes(n));
  const stmts = [];
  for (let i = 0; i < gone.length; i += 90) {
    const part = gone.slice(i, i + 90);
    stmts.push(c.env.DB.prepare(`DELETE FROM staff WHERE name IN (${part.map(() => '?').join(',')})`).bind(...part));
  }
  for (let i = 0; i < fresh.length; i += 90) {
    const part = fresh.slice(i, i + 90);
    stmts.push(c.env.DB.prepare(`INSERT INTO staff (name) VALUES ${part.map(() => '(?)').join(',')}`).bind(...part));
  }
  if (stmts.length) await c.env.DB.batch(stmts);
  return { count: names.length };
}

async function today(c: Ctx) {
  const { settings: s } = await requireRole(c, 'admin');
  await settleAutoHanded(c.env, s, c.now);
  const q = collapse(c.url.searchParams.get('q'));
  const binds: unknown[] = [localDay(c.now, s.timezone)];
  let where = '';
  if (q) {
    where = ` AND (r.code LIKE ?2 ESCAPE '\\' OR r.receiver_name LIKE ?2 ESCAPE '\\' OR r.receiver_phone LIKE ?2 ESCAPE '\\' OR rs.student_name LIKE ?2 ESCAPE '\\')`;
    binds.push(like(q));
  }
  const r = await c.env.DB.prepare(
    `SELECT r.id AS requestId, r.code, rs.student_name AS student, rs.class_name AS class, r.receiver_name AS receiver, r.receiver_phone AS phone,
            rs.status, r.created_at AS createdAt, rs.out_at AS outAt, rs.out_by AS outBy, rs.handed_at AS handedAt, rs.handed_by AS handedBy, rs.manual_by AS manualBy
     FROM requests r JOIN request_students rs ON rs.request_id = r.id WHERE r.day = ?1${where} ORDER BY r.seq DESC, rs.id LIMIT 500`,
  ).bind(...binds).all<Record<string, unknown>>();
  const hm = (v: unknown) => (v ? localHM(v as number, s.timezone) : null);
  return { items: r.results.map((x) => ({ ...x, createdAt: hm(x.createdAt), outAt: hm(x.outAt), handedAt: hm(x.handedAt) })) };
}

async function cancel(c: Ctx) {
  await requireRole(c, 'admin');
  const id = Number((await readBody(c)).requestId) || 0;
  const [, r] = await c.env.DB.batch([
    c.env.DB.prepare(
      "UPDATE requests SET cancelled_at = ?1 WHERE id = ?2 AND cancelled_at IS NULL AND EXISTS (SELECT 1 FROM request_students WHERE request_id = ?2 AND status IN ('new','hold','out'))",
    ).bind(c.now, id),
    c.env.DB.prepare("UPDATE request_students SET status = 'cancelled' WHERE request_id = ? AND status IN ('new','hold','out')").bind(id),
  ]);
  if (!r!.meta.changes) throw new HttpError(409, 'state');
  return { ok: true };
}

const STAT_COLS = `COUNT(*) AS total,
  SUM(rs.manual_by IS NULL) AS viaRequest,
  SUM(rs.manual_by IS NOT NULL) AS manual,
  SUM(rs.status = 'handed') AS handed,
  SUM(rs.status IN ('new','hold')) AS pending,
  ROUND(AVG(CASE WHEN rs.manual_by IS NULL AND rs.out_at - r.created_at BETWEEN 0 AND 14399 THEN (rs.out_at - r.created_at) / 60.0 END), 1) AS avgWaitMin`;
const ZERO = { total: 0, viaRequest: 0, manual: 0, handed: 0, pending: 0, avgWaitMin: null };

async function stats(c: Ctx) {
  const { settings: s } = await requireRole(c, 'admin');
  await settleAutoHanded(c.env, s, c.now);
  const from = c.url.searchParams.get('from') ?? '';
  const to = c.url.searchParams.get('to') ?? '';
  const span = Date.parse(to) - Date.parse(from);
  if (!DAY.test(from) || !DAY.test(to) || !(span >= 0 && span <= 92 * 86400_000)) throw new HttpError(400, 'range');
  const base = `FROM request_students rs JOIN requests r ON r.id = rs.request_id WHERE rs.day BETWEEN ? AND ? AND rs.status <> 'cancelled'`;
  const [per, tot, classes] = await c.env.DB.batch<Record<string, unknown>>([
    c.env.DB.prepare(`SELECT rs.class_name AS class, ${STAT_COLS} ${base} GROUP BY rs.class_name`).bind(from, to),
    c.env.DB.prepare(`SELECT ${STAT_COLS} ${base}`).bind(from, to),
    c.env.DB.prepare('SELECT DISTINCT class_name AS class FROM students'),
  ]);
  const rows = new Map<string, Record<string, unknown>>(classes!.results.map((x) => [x.class as string, { class: x.class, ...ZERO }]));
  for (const x of per!.results) rows.set(x.class as string, x);
  const total = tot!.results[0]!.total ? tot!.results[0] : ZERO;
  return { rows: [...rows.values()].sort((a, b) => String(a.class).localeCompare(String(b.class), 'ar', { numeric: true })), total };
}

export const adminRoutes: Route[] = [
  ['GET', /^\/api\/admin\/settings$/, getAdminSettings],
  ['PUT', /^\/api\/admin\/settings$/, putSettings],
  ['POST', /^\/api\/admin\/service$/, service],
  ['PUT', /^\/api\/admin\/codes$/, putCode],
  ['POST', /^\/api\/admin\/students$/, importStudents],
  ['GET', /^\/api\/admin\/staff$/, getStaff],
  ['PUT', /^\/api\/admin\/staff$/, putStaff],
  ['GET', /^\/api\/admin\/today$/, today],
  ['POST', /^\/api\/admin\/cancel$/, cancel],
  ['GET', /^\/api\/admin\/stats$/, stats],
];

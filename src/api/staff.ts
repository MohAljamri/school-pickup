import { requireRole, type Session } from '../auth';
import { cleanName, collapse, normalizeName } from '../domain/arabic';
import { isOpen } from '../domain/rules';
import { localDay, localHM } from '../domain/time';
import { type Ctx, HttpError, readBody, type Route } from '../http';
import { insertRequest, settleAutoHanded, studentsByIds } from '../store/requests';

const UNDO_SECONDS = 30;
const MANUAL_BY: Record<string, string> = { guardian: 'ولي الأمر (مباشرة)', admin: 'إدارة المدرسة', other: 'جهة أخرى' };
/** ما تتغيّر القائمة إلا بتغيّره؛ ما يتغيّر بمرور الوقت تغطيه قراءة كاملة دورية من الصفحة */
const version = (rev: number, s: Session['settings'], open: boolean) => `${rev}.${+open}.${s.peak_mode}`;

const like = (s: string) => `%${s.replace(/[\\%_]/g, '\\$&')}%`;

const teacherSession = (c: Ctx) => requireRole(c, 'teacher', 'admin');
const gateSession = (c: Ctx) => requireRole(c, 'gate', 'admin');

/** المدير يعمل باسم «الإدارة» دون اختيار اسم */
const actorId = (s: Session) => s.staffId ?? (s.role === 'admin' ? 0 : null);

/** الإجراء يتطلب اسماً مختاراً. الإغلاق يوقف الطلبات الجديدة فقط؛ المفتوحة تُنهى بعده */
function mustAct(c: Ctx, s: Session): number {
  const id = actorId(s);
  if (id === null) throw new HttpError(409, 'name_required');
  return id;
}

async function changed(stmt: D1PreparedStatement) {
  if (!(await stmt.run()).meta.changes) throw new HttpError(409, 'state');
  return { ok: true };
}

const tally = (names: string[]) => names.reduce<Record<string, number>>((m, n) => ({ ...m, [n]: (m[n] ?? 0) + 1 }), {});

async function teacherList(c: Ctx) {
  const session = await teacherSession(c);
  const s = session.settings;
  const open = isOpen(s, c.now);
  await settleAutoHanded(c.env, s, c.now);
  const cls = c.url.searchParams.get('class') ?? '';
  const rev = await c.env.DB.prepare('SELECT rev FROM class_rev WHERE class_name = ?').bind(cls).first<number>('rev');
  const v = version(rev ?? 0, s, open);
  if (c.url.searchParams.get('v') === v) return { unchanged: true };
  const day = localDay(c.now, s.timezone);
  // العدّادات لا تحتاج تحديثاً كل 5 ثوانٍ. تُعدّ في الكود: GROUP BY يضاعف الصفوف المقروءة
  const withCounts = c.url.searchParams.get('counts') !== '0';
  const waiting = c.env.DB.prepare("SELECT class_name FROM request_students WHERE day = ? AND status IN ('new','hold') AND visible_at <= ?").bind(day, c.now);
  const [rows, counts] = await c.env.DB.batch<Record<string, any>>([
    c.env.DB.prepare(
      `SELECT rs.id, rs.student_name, rs.status, rs.note, rs.out_at, rs.out_by, rs.out_staff_id, rs.visible_at, r.created_at, r.geo_status, r.released_at
       FROM request_students rs JOIN requests r ON r.id = rs.request_id
       WHERE rs.day = ? AND rs.class_name = ? AND rs.status <> 'cancelled' AND rs.visible_at <= ? ${open ? '' : "AND rs.status <> 'handed'"} ORDER BY r.created_at, rs.id`,
    ).bind(day, cls, c.now),
    ...(withCounts ? [waiting] : []),
  ]);
  return {
    v,
    open,
    next: !open ? 60 : rows!.results.some((x) => x.status !== 'handed') ? 5 : 10,
    waiting: counts ? tally(counts.results.map((x) => x.class_name)) : null,
    items: rows!.results.map((x) => ({
      rsid: x.id,
      student: x.student_name,
      status: x.status,
      note: x.note,
      requestedAt: localHM(x.created_at, s.timezone),
      waitSec: Math.max(0, c.now - Math.max(x.created_at, x.visible_at)),
      badge: x.geo_status === 'inside' || x.released_at ? 'near' : x.geo_status === 'off' || x.geo_status === 'unset' ? 'none' : 'late',
      outAt: x.out_at ? localHM(x.out_at, s.timezone) : null,
      outBy: x.out_by,
      undoLeft: x.out_staff_id === actorId(session) && x.status === 'out' ? Math.max(0, UNDO_SECONDS - (c.now - x.out_at)) : 0,
    })),
  };
}

async function classes(c: Ctx) {
  await teacherSession(c);
  const r = await c.env.DB.prepare('SELECT DISTINCT class_name FROM students').all<{ class_name: string }>();
  return { classes: r.results.map((x) => x.class_name).sort((a, b) => a.localeCompare(b, 'ar', { numeric: true })) };
}

async function roster(c: Ctx) {
  const { settings: s } = await teacherSession(c);
  const r = await c.env.DB.prepare(
    `SELECT s.id, s.name, EXISTS (SELECT 1 FROM request_students rs WHERE rs.student_id = s.id AND rs.day = ? AND rs.status IN ('new','hold','out')) AS busy
     FROM students s WHERE s.class_name = ? ORDER BY s.name`,
  ).bind(localDay(c.now, s.timezone), c.url.searchParams.get('class') ?? '').all<{ id: number; name: string; busy: number }>();
  return { students: r.results.map((x) => ({ ...x, busy: !!x.busy })) };
}

async function out(c: Ctx) {
  const session = await teacherSession(c);
  const staffId = mustAct(c, session);
  const rsid = Number((await readBody(c)).rsid) || 0;
  return changed(c.env.DB.prepare(
    "UPDATE request_students SET status = 'out', out_at = ?1, out_by = ?2, out_staff_id = ?3 WHERE id = ?4 AND day = ?5 AND visible_at <= ?1 AND status IN ('new','hold')",
  ).bind(c.now, session.name, staffId, rsid, localDay(c.now, session.settings.timezone)));
}

async function hold(c: Ctx) {
  const session = await teacherSession(c);
  mustAct(c, session);
  const b = await readBody(c);
  const note = collapse(b.note).slice(0, 255) || null;
  return changed(c.env.DB.prepare("UPDATE request_students SET status = 'hold', note = ? WHERE id = ? AND day = ? AND status IN ('new','out')")
    .bind(note, Number(b.rsid) || 0, localDay(c.now, session.settings.timezone)));
}

async function undo(c: Ctx) {
  const session = await teacherSession(c);
  const staffId = mustAct(c, session);
  const rsid = Number((await readBody(c)).rsid) || 0;
  return changed(c.env.DB.prepare(
    "UPDATE request_students SET status = 'new', out_at = NULL, out_by = NULL, out_staff_id = NULL WHERE id = ? AND status = 'out' AND manual_by IS NULL AND out_staff_id = ? AND out_at >= ?",
  ).bind(rsid, staffId, c.now - UNDO_SECONDS));
}

async function manual(c: Ctx) {
  const session = await teacherSession(c);
  const staffId = mustAct(c, session);
  if (!isOpen(session.settings, c.now)) throw new HttpError(403, 'closed');
  const b = await readBody(c);
  const receiver = cleanName(b.receiver);
  if (!receiver) throw new HttpError(400, 'name');
  const by = MANUAL_BY[String(b.by)];
  if (!by) throw new HttpError(400, 'by');
  const students = await studentsByIds(c.env, [Number(b.studentId) || 0]);
  if (!students.length) throw new HttpError(400, 'students');
  await settleAutoHanded(c.env, session.settings, c.now);
  const made = await insertRequest(c.env, session.settings, {
    name: receiver, phone: '', students, visibleAt: c.now,
    geo: { status: 'off', distance: null, accuracy: null },
    manual: { by, staffId, staffName: session.name },
  }, c.now);
  return { ok: true, code: made.code };
}

async function gateList(c: Ctx) {
  const session = await gateSession(c);
  const s = session.settings;
  await settleAutoHanded(c.env, s, c.now);
  const open = isOpen(s, c.now);
  const v = version(s.rev, s, open);
  if (c.url.searchParams.get('v') === v) return { unchanged: true };
  const q = collapse(c.url.searchParams.get('q')).slice(0, 60);
  const binds: unknown[] = [localDay(c.now, s.timezone)];
  let where = "rs.status IN ('out','hold')";
  if (q) {
    where = `rs.status <> 'cancelled' AND (r.code LIKE ?2 ESCAPE '\\' OR rs.student_name LIKE ?2 ESCAPE '\\' OR st.norm LIKE ?3 ESCAPE '\\')`;
    binds.push(like(q), like(normalizeName(q)));
  }
  const r = await c.env.DB.prepare(
    `SELECT rs.id AS rsid, r.code, rs.student_name AS student, rs.class_name AS class, r.receiver_name AS receiver, rs.status, rs.out_at AS outAt, rs.out_by AS outBy
     FROM request_students rs JOIN requests r ON r.id = rs.request_id ${q ? 'LEFT JOIN students st ON st.id = rs.student_id' : ''}
     WHERE rs.day = ?1 AND ${where} ORDER BY rs.status <> 'out', rs.out_at, rs.id LIMIT 200`,
  ).bind(...binds).all<Record<string, any>>();
  return {
    v,
    open,
    next: !open ? 60 : r.results.length ? 5 : 10,
    confirm: !s.peak_mode,
    items: r.results.map((x) => ({ ...x, outAt: x.outAt ? localHM(x.outAt, s.timezone) : null })),
  };
}

async function handed(c: Ctx) {
  const session = await gateSession(c);
  const s = session.settings;
  // التسليم مسموح بعد الإغلاق لمن خرج قبله
  if (s.peak_mode) throw new HttpError(409, 'peak');
  if (!session.name) throw new HttpError(409, 'name_required');
  const rsid = Number((await readBody(c)).rsid) || 0;
  return changed(c.env.DB.prepare("UPDATE request_students SET status = 'handed', handed_at = ?, handed_by = ? WHERE id = ? AND day = ? AND status = 'out'")
    .bind(c.now, session.name, rsid, localDay(c.now, s.timezone)));
}

export const staffRoutes: Route[] = [
  ['GET', /^\/api\/teacher$/, teacherList],
  ['GET', /^\/api\/teacher\/classes$/, classes],
  ['GET', /^\/api\/teacher\/students$/, roster],
  ['POST', /^\/api\/teacher\/out$/, out],
  ['POST', /^\/api\/teacher\/hold$/, hold],
  ['POST', /^\/api\/teacher\/undo$/, undo],
  ['POST', /^\/api\/teacher\/manual$/, manual],
  ['GET', /^\/api\/gate$/, gateList],
  ['POST', /^\/api\/gate\/handed$/, handed],
];

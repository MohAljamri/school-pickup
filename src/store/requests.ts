import { cleanName, cleanPhone } from '../domain/arabic';
import { evaluateGeo, isOpen } from '../domain/rules';
import { localDay, localWeekday } from '../domain/time';
import type { Env } from '../env';
import { HttpError } from '../http';
import type { Settings } from './settings';

export const MAX_STUDENTS = 12;
export const RETENTION_DAYS = 90;
const OPEN = "('new','hold','out')";
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** وضع الذروة: من مضى على خروجه المدة المحددة يصير «سُلِّم» */
export async function settleAutoHanded(env: Env, s: Settings, now: number): Promise<void> {
  if (!s.peak_mode) return;
  await env.DB.prepare("UPDATE request_students SET status = 'handed', handed_at = out_at + ?1 WHERE day = ?2 AND status = 'out' AND out_at <= ?3 - ?1")
    .bind(s.peak_minutes * 60, localDay(now, s.timezone), now).run();
}

/** بلا انحياز: تُرمى البايتات التي تتجاوز أكبر مضاعف لطول الأبجدية */
function newToken(): string {
  let t = '';
  while (t.length < 12) {
    for (const b of crypto.getRandomValues(new Uint8Array(24))) if (b < 248 && t.length < 12) t += ALPHABET[b % ALPHABET.length];
  }
  return t;
}

const marks = (n: number) => Array(n).fill('?').join(',');

export interface NewRequest {
  name: string;
  phone: string;
  students: { id: number; name: string; class_name: string }[];
  geo: { status: string; distance: number | null; accuracy: number | null };
  visibleAt: number;
  manual?: { by: string; staffId: number; staffName: string };
}

/** يدرج الطلب وطلبته دفعة واحدة؛ الفهارس الفريدة تحسم السباق */
export async function insertRequest(env: Env, s: Settings, r: NewRequest, now: number): Promise<{ token: string; code: string }> {
  const day = localDay(now, s.timezone);
  const busy = () =>
    env.DB.prepare(`SELECT student_name FROM request_students WHERE day = ? AND status IN ${OPEN} AND student_id IN (${marks(r.students.length)}) LIMIT 1`)
      .bind(day, ...r.students.map((x) => x.id)).first<{ student_name: string }>();

  for (let attempt = 0; attempt < 3; attempt++) {
    const taken = await busy();
    if (taken) throw new HttpError(409, 'duplicate', { student: taken.student_name });
    const prefix = `${'UMTWHFS'[localWeekday(now, s.timezone)]}${day.slice(5, 7)}${day.slice(8)}-`;
    const token = newToken();
    const m = r.manual;
    try {
      const [made] = await env.DB.batch<{ code: string }>([
        env.DB.prepare(
          `INSERT INTO requests (code, day, seq, receiver_name, receiver_phone, token, point, created_at, visible_at, geo_status, geo_distance_m, geo_accuracy_m)
           SELECT ?1 || printf('%03d', n), ?2, n, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11
           FROM (SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM requests WHERE day = ?2) RETURNING code`,
        ).bind(prefix, day, r.name, r.phone, token, s.pickup_point, now, r.visibleAt, r.geo.status, r.geo.distance, r.geo.accuracy),
        ...r.students.map((x) =>
          env.DB.prepare(
            `INSERT INTO request_students (request_id, student_id, student_name, class_name, day, visible_at, status, out_at, out_by, out_staff_id, manual_by)
             VALUES ((SELECT id FROM requests WHERE token = ?),?,?,?,?,?,?,?,?,?,?)`,
          ).bind(token, x.id, x.name, x.class_name, day, r.visibleAt, m ? 'out' : 'new', m ? now : null, m?.staffName ?? null, m?.staffId ?? null, m?.by ?? null),
        ),
      ]);
      return { token, code: made!.results[0]!.code };
    } catch (e) {
      if (!String(e).includes('UNIQUE')) throw e; // طالب سبق إليه طلب آخر: نعيد الفحص
    }
  }
  throw new HttpError(409, 'busy');
}

export async function studentsByIds(env: Env, ids: number[]) {
  const r = await env.DB.prepare(`SELECT id, name, class_name FROM students WHERE id IN (${marks(ids.length)})`)
    .bind(...ids).all<{ id: number; name: string; class_name: string }>();
  return r.results;
}

export async function createRequest(env: Env, s: Settings, input: Record<string, unknown>, now: number) {
  if (!isOpen(s, now)) throw new HttpError(403, 'closed');
  const name = cleanName(input.name);
  if (!name) throw new HttpError(400, 'name');
  const phone = cleanPhone(input.phone);
  if (!phone) throw new HttpError(400, 'phone');
  const ids = [...new Set((Array.isArray(input.studentIds) ? input.studentIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) throw new HttpError(400, 'students');
  if (ids.length > MAX_STUDENTS) throw new HttpError(400, 'toomany');
  const students = await studentsByIds(env, ids);
  if (students.length !== ids.length) throw new HttpError(400, 'students');
  const geo = evaluateGeo(s, input.pos);
  if (geo.reject) throw new HttpError(403, 'geo');
  await settleAutoHanded(env, s, now);
  const made = await insertRequest(env, s, { name, phone, students, geo, visibleAt: now + geo.delayMin * 60 }, now);
  return { ...made, delayMin: geo.delayMin };
}

export async function purgeOld(env: Env, now: number): Promise<void> {
  const cutoff = localDay(now - RETENTION_DAYS * 86400, 'UTC');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM request_students WHERE day < ?').bind(cutoff),
    env.DB.prepare('DELETE FROM requests WHERE day < ?').bind(cutoff),
    env.DB.prepare('DELETE FROM rate WHERE win < ?').bind(now - 2 * 86400),
  ]);
}

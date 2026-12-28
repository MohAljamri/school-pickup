// فحص الذروة: يقيس صفوف D1 لكل عملية على مدرسة بحجم حقيقي ثم يضربها في عدد مرات يوم مزدحم
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { publicRoutes } from '../src/api/public';
import { setupRoutes } from '../src/api/setup';
import { staffRoutes } from '../src/api/staff';
import { localDay, nowSec } from '../src/domain/time';
import type { Env } from '../src/env';
import { handle } from '../src/http';
import { db, login, seedStudents, setupSchool } from './helpers';

const routes = [...setupRoutes, ...publicRoutes, ...staffRoutes];
const base = env as unknown as Env;
const meter = { read: 0, written: 0, queries: 0 };
const count = (r: D1Result<unknown>) => {
  meter.read += r.meta.rows_read ?? 0;
  meter.written += r.meta.rows_written ?? 0;
  meter.queries++;
  return r;
};
const raw = Symbol('raw');
const wrap = (s: D1PreparedStatement): any => ({
  [raw]: s,
  bind: (...a: unknown[]) => wrap(s.bind(...a)),
  all: async () => count(await s.all()),
  run: async () => count(await s.run()),
  first: async (col?: string) => {
    const row = count(await s.all()).results[0] as Record<string, unknown> | undefined;
    return row === undefined ? null : col ? row[col] : row;
  },
});
const DB = {
  prepare: (sql: string) => wrap(base.DB.prepare(sql)),
  batch: async (list: any[]) => (await base.DB.batch(list.map((x) => x[raw]))).map(count),
} as unknown as D1Database;

async function cost(method: string, path: string, cookie = '', body?: unknown) {
  Object.assign(meter, { read: 0, written: 0, queries: 0 });
  const headers: Record<string, string> = { Cookie: cookie, Origin: 'https://app.test', 'CF-Connecting-IP': '203.0.113.9' };
  const req = new Request('https://app.test' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await handle(req, { ...base, DB }, routes, nowSec());
  expect(res.status, `${method} ${path}`).toBe(200);
  return { ...meter, json: (await res.json()) as any };
}

/** يوم مزدحم: 30 معلماً وشاشتا استقبال لساعة كاملة، 400 طلب يتابعها أصحابها 10 دقائق */
// المعلم: قراءة كاملة كل دقيقة، وتغيّر في صفه نحو مرة من كل 8. الاستقبال: كل نصف دقيقة، وما بينها متغيّر دائماً
const DAY = { teacherFull: 30 * 60, teacherChanged: 30 * 660 / 8, teacherSame: 30 * 660 * 7 / 8, gateFull: 2 * 120, gateChanged: 2 * 600, requests: 400, searches: 1200, coldSearches: 200, tracks: 400 * 20, actions: 400 };

describe('busy day stays under half of the free limits', () => {
  it('requests, rows read, rows written, queries per call', async () => {
    await setupSchool();
    const classes = Array.from({ length: 30 }, (_, i) => `صف ${i + 1}`);
    const all = Array.from({ length: 800 }, (_, i) => [`طالب رقم${'أبتثجحخدذر'[i % 10]} ${i} التجريبي`, classes[i % 30]!] as [string, string]);
    for (let i = 0; i < all.length; i += 200) await seedStudents(all.slice(i, i + 200));
    expect(await db.prepare('SELECT COUNT(*) AS n FROM students').first('n')).toBe(800);

    // منتصف الذروة: 400 طلب، 60 ينتظرون، 30 خرجوا، والبقية سُلِّموا
    const day = localDay(nowSec(), (await db.prepare('SELECT timezone FROM settings').first<string>('timezone'))!);
    await db.batch([
      db.prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 400)
         INSERT INTO requests (code, day, seq, receiver_name, receiver_phone, token, point, created_at, visible_at, geo_status)
         SELECT 'C' || i, ?1, i, 'مستلم', '33000000', 'seedtoken' || (100 + i), 'البوابة', ?2, ?2, 'off' FROM n`,
      ).bind(day, nowSec() - 300),
      db.prepare(
        `INSERT INTO request_students (request_id, student_id, student_name, class_name, day, visible_at, status, out_at)
         SELECT r.id, s.id, s.name, s.class_name, r.day, r.visible_at,
                CASE WHEN r.seq <= 60 THEN 'new' WHEN r.seq <= 90 THEN 'out' ELSE 'handed' END,
                CASE WHEN r.seq <= 60 THEN NULL ELSE r.created_at END
         FROM requests r JOIN students s ON s.id = (SELECT MIN(id) FROM students) + r.seq - 1`,
      ),
    ]);

    const teacher = await login('teacher', 'أ. محمد');
    const gate = await login('gate', 'أ. فهد');
    const cls = encodeURIComponent('صف 1');
    const ids = (await db.prepare('SELECT id FROM students ORDER BY id DESC LIMIT 1').all<{ id: number }>()).results.map((x) => x.id);

    const version = (await cost('GET', '/api/teacher?counts=0&class=' + cls, teacher)).json.v as string;
    const ops = {
      teacherSame: await cost('GET', `/api/teacher?counts=0&v=${version}&class=${cls}`, teacher),
      teacher: await cost('GET', '/api/teacher?counts=0&class=' + cls, teacher),
      teacherCounts: await cost('GET', '/api/teacher?class=' + cls, teacher),
      gate: await cost('GET', '/api/gate', gate),
      searchCold: await cost('POST', '/api/search', '', { q: 'التجريبي' }),
      search: await cost('POST', '/api/search', '', { q: 'التجريبي' }),
      request: await cost('POST', '/api/request', '', { name: 'أبو أحمد', phone: '33123456', studentIds: ids }),
    };
    const token = ops.request.json.token as string;
    const track = await cost('GET', '/api/track/' + token);
    const rsid = (await db.prepare('SELECT id FROM request_students ORDER BY id DESC LIMIT 1').first<number>('id'))!;
    const out = await cost('POST', '/api/teacher/out', teacher, { rsid });
    const handed = await cost('POST', '/api/gate/handed', gate, { rsid });

    const total = (k: 'read' | 'written') =>
      ops.teacherCounts[k] * DAY.teacherFull + ops.teacher[k] * DAY.teacherChanged + ops.teacherSame[k] * DAY.teacherSame +
      ops.gate[k] * (DAY.gateFull + DAY.gateChanged) + ops.search[k] * DAY.searches + ops.searchCold[k] * DAY.coldSearches +
      ops.request[k] * DAY.requests + track[k] * DAY.tracks + (out[k] + handed[k]) * DAY.actions;
    const requests = DAY.teacherFull + DAY.teacherChanged + DAY.teacherSame + DAY.gateFull + DAY.gateChanged + DAY.requests + DAY.searches + DAY.tracks + DAY.actions * 2;
    const report = {
      requests, rowsRead: total('read'), rowsWritten: total('written'),
      per: Object.fromEntries(Object.entries({ teacherSame: ops.teacherSame, teacher: ops.teacher, teacherCounts: ops.teacherCounts, gate: ops.gate, searchCold: ops.searchCold, search: ops.search, request: ops.request, track, out, handed }).map(([k, v]) => [k, [v!.read, v!.written, v!.queries]])),
    };
    console.log(JSON.stringify(report));
    expect(report.requests).toBeLessThan(50_000);
    expect(report.rowsRead).toBeLessThan(1_000_000);
    expect(report.rowsWritten).toBeLessThan(50_000);
    for (const [, , queries] of Object.values(report.per)) expect(queries).toBeLessThanOrEqual(50);
  });
});

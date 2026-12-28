// اختبارات ملاحظات المراجعة النهائية
import { env, exports } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { setupRoutes } from '../src/api/setup';
import { localDay, nowSec } from '../src/domain/time';
import type { Env } from '../src/env';
import { handle } from '../src/http';
import { api, CODES, db, login, ORIGIN, parentRequest, reset, seedStudents, setSettings, setupSchool, TZ } from './helpers';

const worker = (exports as unknown as { default: { fetch(r: Request): Promise<Response> } }).default;
const from = (ip: string, path: string, body: unknown) =>
  worker.fetch(new Request(ORIGIN + path, { method: 'POST', headers: { Origin: ORIGIN, 'CF-Connecting-IP': ip }, body: JSON.stringify(body) }));
const lastRs = async () => (await db.prepare('SELECT id FROM request_students ORDER BY id DESC LIMIT 1').first<number>('id'))!;
const list = async (cookie: string) => (await api('GET', '/api/teacher?class=' + encodeURIComponent('1أ'), undefined, cookie)).json;

let ids: number[];
let teacher: string;
let gate: string;
async function prepare() {
  await setupSchool();
  ids = await seedStudents(Array.from({ length: 20 }, (_, i) => [`طالب تجريبي ${'أبتثجحخدذرزسشصضطظعغف'[i]}`, '1أ'] as [string, string]));
  teacher = await login('teacher', 'أ. محمد');
  gate = await login('gate', 'أ. فهد');
}

describe('closing time stops new requests only', () => {
  beforeEach(prepare);
  it('keeps open pickups visible and actionable for the teacher', async () => {
    await parentRequest([ids[0]!]);
    const rsid = await lastRs();
    await setSettings({ close_at: '00:00' });
    expect((await parentRequest([ids[1]!])).status).toBe(403);
    const r = await list(teacher);
    expect(r).toMatchObject({ open: false, next: 60 });
    expect(r.items.map((i: any) => i.rsid)).toEqual([rsid]);
    expect((await api('POST', '/api/teacher/hold', { rsid }, teacher)).status).toBe(200);
    expect((await api('POST', '/api/teacher/out', { rsid }, teacher)).status).toBe(200);
    expect((await api('POST', '/api/teacher/undo', { rsid }, teacher)).status).toBe(200);
    expect((await api('POST', '/api/teacher/manual', { studentId: ids[2], receiver: 'أبو خالد', by: 'guardian' }, teacher)).status).toBe(403);
  });
});

describe('shared school network', () => {
  beforeEach(prepare);
  it('does not count refused requests', async () => {
    expect((await api('POST', '/api/request', { name: '', phone: '1', studentIds: [] })).status).toBe(400);
    expect(await db.prepare("SELECT COALESCE(SUM(hits), 0) AS n FROM rate WHERE bucket LIKE 'submit%'").first('n')).toBe(0);
  });
  it('accepts more than 200 requests a day from one address', async () => {
    await parentRequest([ids[0]!]);
    await db.prepare("UPDATE rate SET hits = 100 WHERE bucket = 'submit'").run();
    await db.prepare("UPDATE rate SET hits = 400 WHERE bucket = 'submit-day'").run();
    expect((await parentRequest([ids[1]!])).status).toBe(200);
    await db.prepare("UPDATE rate SET hits = 400 WHERE bucket = 'submit'").run();
    expect((await parentRequest([ids[2]!])).status).toBe(429);
  });
  it('one login tries the roles of the page, and typos there do not lock the admin page', async () => {
    const r = await api('POST', '/api/login', { roles: ['teacher', 'admin'], code: CODES.admin });
    expect(r.json).toMatchObject({ role: 'admin' });
    for (let i = 0; i < 20; i++) await api('POST', '/api/login', { roles: ['teacher', 'admin'], code: 'wrong-code' });
    expect((await api('POST', '/api/login', { roles: ['teacher', 'admin'], code: CODES.teacher })).status).toBe(429);
    expect((await api('POST', '/api/login', { roles: ['admin'], code: CODES.admin })).status).toBe(200);
  });
});

describe('login guessing', () => {
  beforeEach(() => setupSchool());
  it('counts parallel guesses', async () => {
    const r = await Promise.all(Array.from({ length: 40 }, () => api('POST', '/api/login', { role: 'admin', code: 'wrong-code' })));
    expect(r.filter((x) => x.status === 403).length).toBe(20);
    expect(r.filter((x) => x.status === 429).length).toBe(20);
  });
  it('treats one IPv6 /64 as one address', async () => {
    for (let i = 0; i < 20; i++) await from(`2001:db8:1:2::${i + 1}`, '/api/login', { role: 'admin', code: 'wrong-code' });
    expect((await from('2001:0db8:0001:0002:ffff:0:0:9', '/api/login', { role: 'admin', code: 'wrong-code' })).status).toBe(429);
    expect((await from('2001:db8:1:3::1', '/api/login', { role: 'admin', code: 'wrong-code' })).status).toBe(403);
  });
});

describe('simultaneous and late actions', () => {
  beforeEach(prepare);
  it('accepts twenty different families at the same moment with distinct codes', async () => {
    const r = await Promise.all(ids.map((id) => parentRequest([id])));
    expect(r.map((x) => x.status)).toEqual(Array(20).fill(200));
    expect(new Set(r.map((x) => x.json.code)).size).toBe(20);
  });
  it('refuses to cancel after everything was handed over', async () => {
    const made = (await parentRequest([ids[0]!])).json;
    const rsid = await lastRs();
    await api('POST', '/api/teacher/out', { rsid }, teacher);
    await api('POST', '/api/gate/handed', { rsid }, gate);
    const requestId = await db.prepare('SELECT id FROM requests').first<number>('id');
    expect((await api('POST', '/api/admin/cancel', { requestId }, await login('admin'))).status).toBe(409);
    expect((await api('GET', '/api/track/' + made.token)).json.cancelled).toBe(false);
  });
  it('lists the longest waiting first at the gate so rows do not jump', async () => {
    for (const id of ids.slice(0, 2)) {
      await parentRequest([id]);
      await api('POST', '/api/teacher/out', { rsid: await lastRs() }, teacher);
    }
    await db.prepare('UPDATE request_students SET out_at = out_at - 60 WHERE student_id = ?').bind(ids[0]).run();
    const items = (await api('GET', '/api/gate', undefined, gate)).json.items;
    expect(items.map((x: any) => x.student)).toEqual(['طالب تجريبي أ', 'طالب تجريبي ب']);
  });
});

describe('default setup code', () => {
  it('is refused even with trailing text', async () => {
    await reset();
    const body = { setupCode: 'change-me-before-use # x', school: 'م', point: 'ب', closeAt: '12:00', timezone: TZ, codes: CODES };
    const req = new Request(ORIGIN + '/api/setup', { method: 'POST', headers: { Origin: ORIGIN }, body: JSON.stringify(body) });
    const res = await handle(req, { ...(env as unknown as Env), SETUP_CODE: body.setupCode }, setupRoutes, nowSec());
    expect(res.status).toBe(503);
    expect(localDay(nowSec(), TZ)).toBeTruthy();
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { purgeOld } from '../src/store/requests';
import { localDay, nowSec } from '../src/domain/time';
import { api, db, login, parentRequest, seedStudents, setupSchool, TZ } from './helpers';

let ids: number[];
let admin: string;
const today = () => localDay(nowSec(), TZ);
const stats = async () => (await api('GET', `/api/admin/stats?from=${today()}&to=${today()}`, undefined, admin)).json;

beforeEach(async () => {
  await setupSchool();
  ids = await seedStudents([['أحمد سالم', '1أ'], ['ماجد حسن', '1أ'], ['خالد علي', '2ب'], ['سعد ناصر', '3ج']]);
  admin = await login('admin');
});

describe('day list and cancel', () => {
  it('shows the phone to admin only', async () => {
    await parentRequest([ids[0]!]);
    const r = await api('GET', '/api/admin/today', undefined, admin);
    expect(r.json.items[0]).toMatchObject({ student: 'أحمد سالم', receiver: 'أبو أحمد', phone: '33123456', status: 'new' });
    expect((await api('GET', '/api/admin/today', undefined, await login('gate'))).status).toBe(403);
    expect((await api('GET', '/api/admin/today?q=3312', undefined, admin)).json.items).toHaveLength(1);
    expect((await api('GET', '/api/admin/today?q=zzz', undefined, admin)).json.items).toHaveLength(0);
  });
  it('cancelling a wrong request lets the real parent submit', async () => {
    const first = (await parentRequest([ids[0]!])).json;
    const { requestId } = (await api('GET', '/api/admin/today', undefined, admin)).json.items[0];
    expect((await parentRequest([ids[0]!])).status).toBe(409);
    expect((await api('POST', '/api/admin/cancel', { requestId }, admin)).status).toBe(200);
    expect((await api('GET', '/api/track/' + first.token)).json).toMatchObject({ cancelled: true, next: null });
    expect((await parentRequest([ids[0]!])).status).toBe(200);
  });
});

describe('statistics', () => {
  it('counts per class, lists empty classes and ignores cancelled', async () => {
    const teacher = await login('teacher', 'أ. محمد');
    await parentRequest([ids[0]!]);
    await parentRequest([ids[1]!]);
    await db.prepare("UPDATE requests SET created_at = 1000").run();
    await db.prepare("UPDATE request_students SET status='handed', out_at = 1000 + 180 WHERE student_id = ?").bind(ids[0]).run();
    await db.prepare("UPDATE request_students SET status='handed', out_at = 1000 + 300 WHERE student_id = ?").bind(ids[1]).run();
    await api('POST', '/api/teacher/manual', { studentId: ids[2], receiver: 'أم خالد', by: 'guardian' }, teacher);
    await parentRequest([ids[3]!]);
    await db.prepare("UPDATE request_students SET status='cancelled' WHERE student_id = ?").bind(ids[3]).run();
    const r = await stats();
    expect(r.rows).toEqual([
      { class: '1أ', total: 2, viaRequest: 2, manual: 0, handed: 2, pending: 0, avgWaitMin: 4 },
      { class: '2ب', total: 1, viaRequest: 0, manual: 1, handed: 0, pending: 0, avgWaitMin: null },
      { class: '3ج', total: 0, viaRequest: 0, manual: 0, handed: 0, pending: 0, avgWaitMin: null },
    ]);
    expect(r.total).toMatchObject({ total: 3, manual: 1, handed: 2, avgWaitMin: 4 });
  });
  it('rejects bad or too long ranges', async () => {
    expect((await api('GET', '/api/admin/stats?from=x&to=y', undefined, admin)).status).toBe(400);
    expect((await api('GET', '/api/admin/stats?from=2026-01-01&to=2026-12-31', undefined, admin)).status).toBe(400);
  });
});

describe('retention', () => {
  it('deletes records older than 90 days', async () => {
    await parentRequest([ids[0]!]);
    await parentRequest([ids[1]!]);
    for (const [student, days] of [[ids[0], 92], [ids[1], 88]] as const) {
      const day = localDay(nowSec() - days * 86400, TZ);
      await db.prepare('UPDATE request_students SET day = ? WHERE student_id = ?').bind(day, student).run();
      await db.prepare('UPDATE requests SET day = ? WHERE id = (SELECT request_id FROM request_students WHERE student_id = ?)').bind(day, student).run();
    }
    await purgeOld((await import('cloudflare:workers')).env as any, nowSec());
    expect((await db.prepare('SELECT student_id FROM request_students').all()).results).toEqual([{ student_id: ids[1] }]);
    expect(await db.prepare('SELECT COUNT(*) n FROM requests').first()).toEqual({ n: 1 });
  });
});

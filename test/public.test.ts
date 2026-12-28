import { beforeEach, describe, expect, it } from 'vitest';
import { evaluateGeo } from '../src/domain/rules';
import { api, db, login, parentRequest, seedStudents, setupSchool } from './helpers';

const school = { geo_mode: 'soft', school_lat: 26.2, school_lng: 50.5, geo_radius_m: 1000, geo_delay_min: 10, geo_max_acc_m: 150 } as any;
const near = { lat: 26.2045, lng: 50.5, acc: 20, age: 1 }; // ~500m
const far = { lat: 26.227, lng: 50.5, acc: 20, age: 1 }; // ~3km

describe('location rules', () => {
  it('off means no delay', () => {
    expect(evaluateGeo({ ...school, geo_mode: 'off' }, null)).toMatchObject({ status: 'off', delayMin: 0, reject: false });
  });
  it('classifies positions', () => {
    expect(evaluateGeo(school, near)).toMatchObject({ status: 'inside', delayMin: 0 });
    expect(evaluateGeo(school, far)).toMatchObject({ status: 'outside', delayMin: 10, reject: false });
    expect(evaluateGeo({ ...school, geo_mode: 'strict' }, far)).toMatchObject({ reject: true });
    expect(evaluateGeo(school, { ...near, acc: 400 }).status).toBe('weak');
    expect(evaluateGeo(school, { ...near, age: 61 }).status).toBe('weak');
    expect(evaluateGeo(school, null).status).toBe('none');
    expect(evaluateGeo({ ...school, school_lat: null }, far)).toMatchObject({ status: 'unset', delayMin: 0 });
  });
});

describe('parent request', () => {
  let ids: number[];
  beforeEach(async () => {
    await setupSchool();
    ids = await seedStudents(Array.from({ length: 13 }, (_, i): [string, string] => [`طالب ${'أبتثجحخدذرزسش'[i]} سالم`, '1أ']));
  });
  const track = async (token: string) => (await api('GET', '/api/track/' + token)).json;
  const rowStatus = () => db.prepare('SELECT status FROM request_students ORDER BY id LIMIT 1').first<string>('status');

  it('issues a token and a running code', async () => {
    const a = await parentRequest([ids[0]!, ids[1]!]);
    const b = await parentRequest([ids[2]!]);
    expect(a.json.token).toMatch(/^[a-z2-9]{12}$/);
    expect(a.json.code).toMatch(/^[UMTWHFS]\d{4}-001$/);
    expect(b.json.code.endsWith('-002')).toBe(true);
  });
  it('blocks a duplicate and names the student', async () => {
    await parentRequest([ids[0]!]);
    const r = await parentRequest([ids[0]!]);
    expect(r.status).toBe(409);
    expect(r.json).toMatchObject({ error: 'duplicate', student: 'طالب أ سالم' });
  });
  it('lets exactly one of two simultaneous requests through', async () => {
    const r = await Promise.all([parentRequest([ids[0]!]), parentRequest([ids[0]!])]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    expect((await db.prepare('SELECT COUNT(*) n FROM requests').first())).toEqual({ n: 1 });
  });
  it('validates input', async () => {
    expect((await parentRequest(ids)).json.error).toBe('toomany');
    expect((await parentRequest([999999])).json.error).toBe('students');
    expect((await parentRequest([])).json.error).toBe('students');
    expect((await parentRequest([ids[0]!], { name: 'أ' })).json.error).toBe('name');
    expect((await parentRequest([ids[0]!], { phone: '12' })).json.error).toBe('phone');
  });
  it('is refused when closed', async () => {
    await setupSchool({ open: false });
    expect((await parentRequest([1])).json.error).toBe('closed');
  });
  it('tracks without leaking private data', async () => {
    const { token } = (await parentRequest([ids[0]!])).json;
    const t = await track(token);
    expect(t.students[0]).toMatchObject({ name: 'طالب أ سالم', status: 'new', canConfirm: false });
    expect(JSON.stringify(t)).not.toMatch(/33123456|أبو أحمد|203\.0\.113|lat|lng/);
    expect((await api('GET', '/api/track/zzzzzzzzzzzz')).status).toBe(404);
  });
  it('confirms arrival only for its own student once out', async () => {
    const { token } = (await parentRequest([ids[0]!])).json;
    const other = (await parentRequest([ids[1]!])).json.token;
    const rsid = (await track(token)).students[0].rsid;
    expect((await api('POST', `/api/track/${token}/confirm`, { rsid })).status).toBe(409);
    await db.prepare("UPDATE request_students SET status='out', out_at=unixepoch() WHERE id=?").bind(rsid).run();
    expect((await api('POST', `/api/track/${other}/confirm`, { rsid })).status).toBe(409);
    expect((await api('POST', `/api/track/${token}/confirm`, { rsid })).status).toBe(200);
    expect(await rowStatus()).toBe('handed');
    expect((await track(token)).next).toBeNull();
  });
  it('delays a far parent and releases on arrival', async () => {
    await setupSchool({ geo_mode: 'soft', school_lat: 26.2, school_lng: 50.5 });
    const [id] = await seedStudents([['بعيد سالم', '1']]);
    const r = await parentRequest([id!], { pos: far });
    expect(r.json.delayMin).toBe(10);
    const url = `/api/track/${r.json.token}/arrived`;
    expect((await api('POST', url, { pos: far })).json.released).toBe(false);
    expect((await track(r.json.token)).delayLeft).toBeGreaterThan(500);
    expect((await api('POST', url, { pos: near })).json.released).toBe(true);
    expect((await track(r.json.token)).delayLeft).toBe(0);
  });
  it('rejects a far parent in strict mode', async () => {
    await setupSchool({ geo_mode: 'strict', school_lat: 26.2, school_lng: 50.5 });
    const [id] = await seedStudents([['بعيد سالم', '1']]);
    expect((await parentRequest([id!], { pos: far })).json.error).toBe('geo');
  });
  it('in peak mode an out student becomes handed and can be requested again', async () => {
    await setupSchool({ peak_mode: 1 });
    const [id] = await seedStudents([['ذروة سالم', '1']]);
    const { token } = (await parentRequest([id!])).json;
    await db.prepare("UPDATE request_students SET status='out', out_at=unixepoch()-240").run();
    expect((await track(token)).students[0].status).toBe('handed');
    expect((await parentRequest([id!])).status).toBe(200);
  });
  it('cannot be made by a staff-only route without login', async () => {
    expect((await api('GET', '/api/admin/today')).status).toBe(401);
    expect((await api('GET', '/api/gate', undefined, await login('teacher'))).status).toBe(403);
  });
});

describe('cheaper parent traffic', () => {
  let ids: number[];
  beforeEach(async () => {
    await setupSchool();
    ids = await seedStudents([['أحمد سالم', '1أ']]);
  });
  const found = async (q: string) => (await api('POST', '/api/search', { q })).json.students.map((s: any) => s.name);

  it('keeps searching the current list after students are added or removed', async () => {
    expect(await found('سالم')).toEqual(['أحمد سالم']);
    await seedStudents([['ماجد سالم', '1أ']]);
    expect(await found('سالم')).toEqual(['أحمد سالم', 'ماجد سالم']);
    await db.prepare('DELETE FROM students WHERE id = ?').bind(ids[0]).run();
    expect(await found('سالم')).toEqual(['ماجد سالم']);
  });
  it('asks less often while the parent is only waiting', async () => {
    const { token } = (await parentRequest(ids)).json;
    expect((await api('GET', '/api/track/' + token)).json.next).toBe(30);
    await db.prepare("UPDATE request_students SET status = 'out', out_at = visible_at").run();
    expect((await api('GET', '/api/track/' + token)).json.next).toBe(15);
  });
  it('accepts 400 requests in ten minutes from one network address', async () => {
    await parentRequest(ids);
    await db.prepare("UPDATE rate SET hits = 399 WHERE bucket = 'submit'").run();
    await db.prepare("DELETE FROM request_students").run();
    expect((await parentRequest(ids)).status).toBe(200);
    await db.prepare("DELETE FROM request_students").run();
    expect((await parentRequest(ids)).status).toBe(429);
  });
});

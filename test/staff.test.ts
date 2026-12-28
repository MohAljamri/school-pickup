import { beforeEach, describe, expect, it } from 'vitest';
import { api, db, login, parentRequest, seedStudents, setSettings, setupSchool } from './helpers';

let ids: number[];
let teacher: string;
let gate: string;

async function prepare(opts: Record<string, unknown> = {}) {
  await setupSchool(opts);
  ids = await seedStudents([['أحمد سالم', '1أ'], ['خالد علي', '2ب'], ['ماجد حسن', '1أ']]);
  teacher = await login('teacher', 'أ. محمد');
  gate = await login('gate', 'أ. فهد');
}
const list = async (cookie = teacher, cls = '1أ') => (await api('GET', '/api/teacher?class=' + encodeURIComponent(cls), undefined, cookie)).json;
const act = (what: string, rsid: number, cookie = teacher, extra = {}) => api('POST', '/api/teacher/' + what, { rsid, ...extra }, cookie);
const gateList = async (q = '') => (await api('GET', '/api/gate?q=' + encodeURIComponent(q), undefined, gate)).json;
const request = async (i = 0) => {
  await parentRequest([ids[i]!]);
  return (await db.prepare('SELECT id FROM request_students ORDER BY id DESC LIMIT 1').first<number>('id'))!;
};

describe('teacher', () => {
  beforeEach(() => prepare());
  it('sees only the visible requests of one class, without receiver details', async () => {
    await request(0);
    await request(1);
    await request(2);
    await db.prepare('UPDATE request_students SET visible_at = visible_at + 600 WHERE student_id = ?').bind(ids[2]).run();
    const r = await list();
    expect(r.items.map((i: any) => i.student)).toEqual(['أحمد سالم']);
    expect(r.waiting).toEqual({ '1أ': 1, '2ب': 1 });
    expect(r.next).toBe(5);
    expect(JSON.stringify(r)).not.toMatch(/33123456|أبو أحمد/);
  });
  it('leaves out the class counts when the page does not need them', async () => {
    await request(0);
    const r = (await api('GET', '/api/teacher?counts=0&class=' + encodeURIComponent('1أ'), undefined, teacher)).json;
    expect(r.waiting).toBeNull();
    expect(r.items).toHaveLength(1);
  });
  it('lists classes and a class roster', async () => {
    expect((await api('GET', '/api/teacher/classes', undefined, teacher)).json.classes).toEqual(['1أ', '2ب']);
    await request(0);
    const roster = (await api('GET', '/api/teacher/students?class=' + encodeURIComponent('1أ'), undefined, teacher)).json.students;
    expect(roster.map((s: any) => [s.name, s.busy])).toEqual([['أحمد سالم', true], ['ماجد حسن', false]]);
  });
  it('lets exactly one of two presses succeed', async () => {
    const id = await request();
    const r = await Promise.all([act('out', id), act('out', id)]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
  });
  it('lets the admin act and undo without choosing a name', async () => {
    const id = await request();
    const admin = await login('admin');
    expect((await act('out', id, admin)).status).toBe(200);
    expect((await list(admin)).items[0]).toMatchObject({ outBy: 'الإدارة' });
    expect((await list(admin)).items[0].undoLeft).toBeGreaterThan(25);
    expect((await act('undo', id, admin)).status).toBe(200);
  });
  it('holds then releases', async () => {
    const id = await request();
    expect((await act('hold', id, teacher, { note: 'في المرافق' })).status).toBe(200);
    expect((await list()).items[0]).toMatchObject({ status: 'hold', note: 'في المرافق' });
    expect((await act('out', id)).status).toBe(200);
  });
  it('undoes only own presses within 30 seconds', async () => {
    const id = await request();
    await act('out', id);
    expect((await list()).items[0].undoLeft).toBeGreaterThan(25);
    expect((await act('undo', id, await login('teacher', 'أ. سالم'))).status).toBe(409);
    expect((await act('undo', id)).status).toBe(200);
    await act('out', id);
    await db.prepare('UPDATE request_students SET out_at = out_at - 31').run();
    expect((await act('undo', id)).status).toBe(409);
  });
  it('must pick a name first', async () => {
    const id = await request();
    const r = await act('out', id, await login('teacher'));
    expect(r.status).toBe(409);
    expect(r.json.error).toBe('name_required');
  });
  it('records a manual dismissal unless the student already has a request', async () => {
    const body = { studentId: ids[2], receiver: 'أم ماجد', by: 'guardian' };
    expect((await api('POST', '/api/teacher/manual', body, teacher)).status).toBe(200);
    expect(await db.prepare('SELECT status, manual_by, out_by FROM request_students').first()).toEqual({ status: 'out', manual_by: 'ولي الأمر (مباشرة)', out_by: 'أ. محمد' });
    expect((await api('POST', '/api/teacher/manual', body, teacher)).status).toBe(409);
    expect((await api('POST', '/api/teacher/manual', { ...body, studentId: ids[0], receiver: 'أ' }, teacher)).status).toBe(400);
  });
  it('slows its polling and keeps open requests after the service stops', async () => {
    const id = await request();
    await setSettings({ service_day: null });
    expect(await list()).toMatchObject({ open: false, next: 60 });
    expect((await list()).items.map((i: any) => i.rsid)).toEqual([id]);
    expect((await act('out', id)).status).toBe(200);
  });
});

describe('gate', () => {
  beforeEach(() => prepare());
  it('confirms only students who are out', async () => {
    const id = await request();
    expect((await api('POST', '/api/gate/handed', { rsid: id }, gate)).status).toBe(409);
    await act('out', id);
    expect((await gateList()).items[0]).toMatchObject({ student: 'أحمد سالم', receiver: 'أبو أحمد', status: 'out', outBy: 'أ. محمد' });
    expect(JSON.stringify(await gateList())).not.toContain('33123456');
    expect((await api('POST', '/api/gate/handed', { rsid: id }, gate)).status).toBe(200);
    expect((await gateList()).items).toEqual([]);
    expect((await gateList('احمد')).items).toHaveLength(1);
  });
  it('finds by request code', async () => {
    const r = await parentRequest([ids[0]!]);
    expect((await gateList(r.json.code)).items).toHaveLength(1);
  });
  it('has no confirm step in peak mode', async () => {
    await prepare({ peak_mode: 1 });
    const id = await request();
    await act('out', id);
    expect((await gateList()).confirm).toBe(false);
    expect((await api('POST', '/api/gate/handed', { rsid: id }, gate)).status).toBe(409);
    await db.prepare('UPDATE request_students SET out_at = out_at - 200').run();
    expect((await gateList()).items).toEqual([]);
    expect((await gateList('أحمد')).items[0].status).toBe('handed');
  });
});

describe('polling only reads the list again when something changed', () => {
  beforeEach(() => prepare());
  const poll = async (path: string, cookie: string) => (await api('GET', path, undefined, cookie)).json;
  const cls = '/api/teacher?counts=0&class=' + encodeURIComponent('1أ');

  it('answers "unchanged" to a teacher until a request arrives or moves', async () => {
    const first = await poll(cls, teacher);
    expect(await poll(`${cls}&v=${first.v}`, teacher)).toEqual({ unchanged: true });
    const rsid = await request(0);
    const second = await poll(`${cls}&v=${first.v}`, teacher);
    expect(second.items).toHaveLength(1);
    await act('out', rsid);
    expect((await poll(`${cls}&v=${second.v}`, teacher)).items[0].status).toBe('out');
  });
  it('does the same at the gate, and notices closing and peak mode', async () => {
    const first = await poll('/api/gate', gate);
    expect(await poll('/api/gate?v=' + first.v, gate)).toEqual({ unchanged: true });
    await setSettings({ peak_mode: 1 });
    const second = await poll('/api/gate?v=' + first.v, gate);
    expect(second.confirm).toBe(false);
    await setSettings({ service_day: null });
    expect((await poll('/api/gate?v=' + second.v, gate)).open).toBe(false);
  });
  it('slows down when nobody is waiting', async () => {
    expect((await poll(cls, teacher)).next).toBe(10);
    expect((await poll('/api/gate', gate)).next).toBe(10);
    await act('out', await request(0));
    expect((await poll('/api/gate', gate)).next).toBe(5);
  });
});

describe('one class is not disturbed by another', () => {
  beforeEach(() => prepare());
  it('stays "unchanged" for a teacher when the request is for a different class', async () => {
    const cls = '/api/teacher?counts=0&class=' + encodeURIComponent('1أ');
    const first = (await api('GET', cls, undefined, teacher)).json;
    await request(1); // خالد في 2ب
    expect((await api('GET', `${cls}&v=${first.v}`, undefined, teacher)).json).toEqual({ unchanged: true });
  });
});

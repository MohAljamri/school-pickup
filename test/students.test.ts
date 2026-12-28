import { beforeEach, describe, expect, it } from 'vitest';
import { api, db, login, parentRequest, seedStudents, setupSchool } from './helpers';

const search = async (q: string) => (await api('POST', '/api/search', { q })).json.students as { name: string; class: string }[];
const count = async () => (await db.prepare('SELECT COUNT(*) n FROM students').first<{ n: number }>())!.n;

describe('import', () => {
  beforeEach(() => setupSchool());
  it('skips incomplete rows and keeps namesakes in different classes', async () => {
    const admin = await login('admin');
    const rows = [{ name: 'علي  حسن ', class: '1أ' }, { name: 'علي حسن', class: '2ب' }, { name: '', class: '1أ' }, { name: 'بلا صف', class: ' ' }];
    const r = await api('POST', '/api/admin/students', { rows, mode: 'replace', first: true }, admin);
    expect(r.json).toEqual({ added: 2, skipped: 2 });
    expect(await count()).toBe(2);
  });
  it('takes 800 rows in chunks; replace clears but keeps past requests', async () => {
    const [id] = await seedStudents([['طالب قديم', '1أ']]);
    expect((await parentRequest([id!])).status).toBe(200);
    const admin = await login('admin');
    for (let c = 0; c < 4; c++) {
      const rows = Array.from({ length: 200 }, (_, i) => ({ name: `طالب رقم ${c * 200 + i}`, class: `${(i % 6) + 1}` }));
      expect((await api('POST', '/api/admin/students', { rows, mode: 'replace', first: c === 0 }, admin)).status).toBe(200);
    }
    expect(await count()).toBe(800);
    expect(await db.prepare('SELECT student_name FROM request_students').first()).toEqual({ student_name: 'طالب قديم' });
  });
  it('refuses oversized chunks and teachers', async () => {
    const rows = Array.from({ length: 201 }, () => ({ name: 'اسم ما', class: '1' }));
    expect((await api('POST', '/api/admin/students', { rows, mode: 'append' }, await login('admin'))).status).toBe(400);
    expect((await api('POST', '/api/admin/students', { rows: [], mode: 'append' }, await login('teacher'))).status).toBe(403);
  });
  it('stores staff names without blanks or repeats', async () => {
    const admin = await login('admin');
    await api('PUT', '/api/admin/staff', { names: ['أ. محمد', ' ', 'أ. محمد', 'أ. سالم'] }, admin);
    expect((await api('GET', '/api/admin/staff', undefined, admin)).json.names).toEqual(['أ. سالم', 'أ. محمد']);
    expect((await api('GET', '/api/staff-names', undefined, await login('teacher'))).json.staff).toHaveLength(2);
    expect((await api('GET', '/api/staff-names')).status).toBe(401);
  });
});

describe('search', () => {
  beforeEach(async () => {
    await setupSchool();
    await seedStudents([['فاطمةُ علي', '1'], ['عبد الله سالم', '2'], ['يوسف% خالد', '3'], ...Array.from({ length: 9 }, (_, i): [string, string] => [`سعيد محمد ${i}`, '4']), ['محمد سعيد', '5']]);
  });
  it('matches spelling variants', async () => {
    expect((await search('فاطمه'))[0]!.name).toBe('فاطمةُ علي');
    expect((await search('عبدالله'))[0]!.name).toBe('عبد الله سالم');
  });
  it('needs three letters and no digits', async () => {
    expect(await search('فا')).toEqual([]);
    expect(await search('سعيد 1')).toEqual([]);
  });
  it('caps at eight with prefix matches first', async () => {
    const r = await search('محمد');
    expect(r).toHaveLength(8);
    expect(r[0]!.name).toBe('محمد سعيد');
  });
  it('treats wildcards literally', async () => {
    expect(await search('%%%')).toEqual([]);
    expect(await search('___')).toEqual([]);
  });
  it('is closed with the service', async () => {
    await setupSchool({ open: false });
    expect((await api('POST', '/api/search', { q: 'محمد' })).status).toBe(403);
  });
});

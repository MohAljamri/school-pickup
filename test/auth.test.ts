import { beforeEach, describe, expect, it } from 'vitest';
import { isOpen } from '../src/domain/rules';
import { api, CODES, db, login, reset, setupSchool, setSettings } from './helpers';

const setupBody = { setupCode: 'test-setup-code', school: 'م', point: 'البوابة', closeAt: '12:00', timezone: 'Asia/Bahrain', codes: CODES };

describe('setup', () => {
  beforeEach(reset);
  it('refuses a wrong setup code', async () => {
    expect((await api('POST', '/api/setup', { ...setupBody, setupCode: 'nope' })).status).toBe(403);
  });
  it('runs once', async () => {
    expect((await api('POST', '/api/setup', setupBody)).status).toBe(200);
    expect((await api('POST', '/api/setup', setupBody)).status).toBe(409);
  });
  it('requires three different codes of 6+ characters', async () => {
    expect((await api('POST', '/api/setup', { ...setupBody, codes: { ...CODES, gate: CODES.teacher } })).status).toBe(400);
    expect((await api('POST', '/api/setup', { ...setupBody, codes: { ...CODES, gate: '123' } })).status).toBe(400);
  });
  it('state before setup says so', async () => {
    expect((await api('GET', '/api/state')).json).toMatchObject({ setup: false });
  });
});

describe('sessions', () => {
  beforeEach(() => setupSchool());
  it('locks out after ten wrong codes but never counts good logins', async () => {
    for (let i = 0; i < 3; i++) await login('teacher');
    for (let i = 0; i < 20; i++) expect((await api('POST', '/api/login', { role: 'teacher', code: 'wrong-code' })).status).toBe(403);
    expect((await api('POST', '/api/login', { role: 'teacher', code: 'wrong-code' })).status).toBe(429);
  });
  it('changing the teacher code ends teacher sessions', async () => {
    const teacher = await login('teacher');
    const admin = await login('admin');
    expect((await api('GET', '/api/me', undefined, teacher)).status).toBe(200);
    expect((await api('PUT', '/api/admin/codes', { role: 'teacher', code: 'new-code-9' }, admin)).status).toBe(200);
    expect((await api('GET', '/api/me', undefined, teacher)).status).toBe(401);
  });
  it('rejects a forged cookie', async () => {
    const admin = await login('admin');
    expect((await api('GET', '/api/admin/settings', undefined, admin.slice(0, -2) + 'zz')).status).toBe(401);
  });
  it('keeps teacher and gate out of admin settings', async () => {
    for (const role of ['teacher', 'gate'] as const) {
      expect((await api('GET', '/api/admin/settings', undefined, await login(role))).status).toBe(403);
    }
  });
  it('refuses a cross-origin POST', async () => {
    expect((await api('POST', '/api/login', { role: 'teacher', code: CODES.teacher }, undefined, 'https://evil.test')).status).toBe(403);
  });
  it('never returns codes or the session key', async () => {
    const r = await api('GET', '/api/admin/settings', undefined, await login('admin'));
    expect(Object.keys(r.json).filter((k) => /code|key|epoch/.test(k))).toEqual([]);
  });
});

describe('service window', () => {
  const at = (iso: string) => Date.parse(iso) / 1000;
  const s = { service_day: '2026-12-28', close_at: '12:00', timezone: 'Asia/Bahrain' } as any;
  it('is open only on its own day before closing', () => {
    expect(isOpen(s, at('2026-12-28T11:59:00+03:00'))).toBe(true);
    expect(isOpen(s, at('2026-12-28T12:00:00+03:00'))).toBe(false);
    expect(isOpen(s, at('2026-12-29T09:00:00+03:00'))).toBe(false);
  });
});

describe('service switch and settings', () => {
  beforeEach(() => setupSchool({ open: false }));
  it('admin opens and closes; teacher cannot', async () => {
    const admin = await login('admin');
    expect((await api('POST', '/api/admin/service', { on: true }, await login('teacher'))).status).toBe(403);
    expect((await api('POST', '/api/admin/service', { on: true }, admin)).status).toBe(200);
    expect((await api('GET', '/api/state')).json.open).toBe(true);
    await api('POST', '/api/admin/service', { on: false }, admin);
    expect((await api('GET', '/api/state')).json.open).toBe(false);
  });
  it('will not open after closing time', async () => {
    await setSettings({ close_at: '00:00' });
    expect((await api('POST', '/api/admin/service', { on: true }, await login('admin'))).status).toBe(409);
  });
  it('validates ranges and saves good values', async () => {
    const admin = await login('admin');
    const good = { ...(await api('GET', '/api/admin/settings', undefined, admin)).json, close_at: '12:00' };
    expect((await api('PUT', '/api/admin/settings', good, admin)).status).toBe(200);
    for (const bad of [{ geo_radius_m: 49 }, { peak_minutes: 31 }, { geo_delay_min: 61 }, { close_at: '25:00' }, { timezone: 'Mars/Base' }, { school_lat: 95, school_lng: 1 }]) {
      expect((await api('PUT', '/api/admin/settings', { ...good, ...bad }, admin)).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await api('PUT', '/api/admin/settings', { ...good, geo_mode: 'soft', school_lat: 26.2, school_lng: 50.5 }, admin)).status).toBe(200);
    expect((await db.prepare('SELECT geo_mode, school_lat FROM settings').first())).toEqual({ geo_mode: 'soft', school_lat: 26.2 });
  });
});

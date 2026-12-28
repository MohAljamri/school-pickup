import { describe, expect, it } from 'vitest';
import { cleanName, cleanPhone, normalizeName } from '../src/domain/arabic';
import { localDay, localHM, localWeekday } from '../src/domain/time';

describe('school-local time', () => {
  const t = Date.UTC(2026, 11, 27, 22, 30) / 1000; // 01:30 on the 28th in Bahrain
  it('uses the school timezone, not UTC', () => {
    expect(localDay(t, 'Asia/Bahrain')).toBe('2026-12-28');
    expect(localHM(t, 'Asia/Bahrain')).toBe('01:30');
    expect(localDay(t, 'UTC')).toBe('2026-12-27');
    expect(localWeekday(t, 'Asia/Bahrain')).toBe(1); // Monday
  });
});

describe('arabic input', () => {
  it('normalises spelling variants', () => {
    expect(normalizeName('عبد الله  أحمد')).toBe(normalizeName('عبدالله احمد'));
    expect(normalizeName('فاطمةُ مُصطفى')).toBe('فاطمه مصطفي');
  });
  it('cleans phone numbers', () => {
    expect(cleanPhone('٣٣١٢ ٣٤٥٦')).toBe('33123456');
    expect(cleanPhone('+973 33123456')).toBe('+97333123456');
    expect(cleanPhone('123')).toBeNull();
  });
  it('cleans receiver names', () => {
    expect(cleanName('  أ ')).toBeNull();
    expect(cleanName('  محمد   علي ')).toBe('محمد علي');
    expect(cleanName('123456')).toBeNull();
  });
});

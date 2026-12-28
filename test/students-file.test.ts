import { describe, expect, it } from 'vitest';
// @ts-expect-error وحدة متصفح بلا أنواع
import { parseCsv, toStudents } from '../public/js/students-file.js';

describe('students file', () => {
  it('reads CSV with BOM, quotes and Windows line ends', () => {
    expect(parseCsv('\uFEFFالاسم,الصف\r\n"فهد, يوسف",2أ\r\n')).toEqual([['الاسم', 'الصف'], ['فهد, يوسف', '2أ']]);
  });
  it('reads semicolon separated CSV', () => {
    expect(parseCsv('الاسم;الصف\nعلي;1')).toEqual([['الاسم', 'الصف'], ['علي', '1']]);
  });
  it('finds columns by header among extra columns and skips blanks', () => {
    const rows = [['م', 'الصف', 'اسم الطالب'], [1, '1أ', 'علي حسن'], [null, null, null], [2, 3, 'سالم']];
    expect(toStudents(rows)).toEqual([{ name: 'علي حسن', class: '1أ' }, { name: 'سالم', class: '3' }]);
  });
  it('falls back to the first two columns when there is no header', () => {
    expect(toStudents([['علي حسن', '1أ']])).toEqual([{ name: 'علي حسن', class: '1أ' }]);
  });
});

// @ts-expect-error وحدة متصفح بلا أنواع
import { decodeCsv, duplicates } from '../public/js/students-file.js';

describe('messy student files', () => {
  const one = (rows: unknown[][]) => toStudents(rows);
  it('finds the right columns and never takes the personal number', () => {
    expect(one([['الرقم الشخصي', 'اسم الطالب', 'الفصل'], ['900101', 'علي حسن', '1أ']])).toEqual([{ name: 'علي حسن', class: '1أ' }]);
  });
  it('skips a title above the headers', () => {
    expect(one([['كشف الطلبة'], [], ['م', 'الاسم', 'الصف'], [1, 'علي حسن', '1أ']])).toEqual([{ name: 'علي حسن', class: '1أ' }]);
  });
  it('joins class and section', () => {
    expect(one([['الاسم', 'الصف', 'الشعبة'], ['علي', 1, 'أ']])).toEqual([{ name: 'علي', class: '1 أ' }]);
  });
  it('does not read a class column as the name', () => {
    expect(one([['اسم الصف', 'اسم الطالب'], ['1أ', 'علي']])).toEqual([{ name: 'علي', class: '1أ' }]);
  });
  it('refuses unknown columns, number names, date classes and broken text', () => {
    expect(() => one([['a', 'b', 'c'], ['1', 'علي', '1أ']])).toThrow(/العناوين/);
    expect(() => one([['900101', 'علي حسن'], ['900102', 'سالم']])).toThrow(/أرقام/);
    expect(() => one([['الاسم', 'الصف'], ['علي', new Date('2026-01-02')]])).toThrow(/تاريخ/);
    expect(() => one([['الاسم', 'الصف'], ['\uFFFD\uFFFD', '1']])).toThrow(/ترميز/);
  });
  it('decodes a Windows-1256 CSV', () => {
    const bytes = new Uint8Array([0xc7, 0xe1, 0xc7, 0xd3, 0xe3]); // الاسم
    expect(decodeCsv(bytes.buffer)).toBe('الاسم');
  });
  it('reports repeated rows', () => {
    expect(duplicates([{ name: 'علي', class: '1' }, { name: 'علي', class: '1' }, { name: 'علي', class: '2' }])).toBe(1);
  });
});

describe('repeated header rows', () => {
  it('are not imported as students, and a name containing «اسم» is kept', () => {
    expect(toStudents([['الاسم', 'الصف'], ['باسم علي', 'صف 1'], ['الاسم', 'الصف'], ['ﺳﺎﻟﻢ', '1ب']]))
      .toEqual([{ name: 'باسم علي', class: 'صف 1' }, { name: 'سالم', class: '1ب' }]);
  });
});

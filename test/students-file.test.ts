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

/** CSV إلى صفوف: يقبل علامة BOM والاقتباس والفاصلة أو الفاصلة المنقوطة */
export function parseCsv(text) {
  const s = text.replace(/^\uFEFF/, '');
  const first = s.split('\n', 1)[0];
  const sep = first.split(';').length > first.split(',').length ? ';' : ',';
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

export class FileError extends Error {
  name = 'FileError';
}

/** UTF-8، وإن ظهرت حروف مكسورة فالملف محفوظ بترميز ويندوز العربي */
export function decodeCsv(buffer) {
  const utf = new TextDecoder('utf-8').decode(buffer);
  return utf.includes('\uFFFD') ? new TextDecoder('windows-1256').decode(buffer) : utf;
}

function columns(row) {
  const at = { name: -1, class: -1, section: -1 };
  row.forEach((h, i) => {
    const kind = /شعبة/.test(h) ? 'section' : /صف|فصل/.test(h) ? 'class' : /اسم/.test(h) ? 'name' : null;
    if (kind && at[kind] < 0) at[kind] = i;
  });
  return at.name >= 0 && (at.class >= 0 || at.section >= 0) ? at : null;
}

/** يبحث عن صف العناوين في أول عشرة صفوف؛ وبلا عناوين لا يقبل إلا عمودين */
export function toStudents(rows) {
  const text = (v) => {
    if (v instanceof Date) throw new FileError('في الملف خلية حوّلها Excel إلى تاريخ (مثل 1/2). اجعل تنسيق عمود الصف «نص» ثم أعد الحفظ.');
    const s = String(v ?? '').normalize('NFKC').trim();
    if (s.includes('\uFFFD')) throw new FileError('ترميز الملف غير معروف. احفظه بصيغة xlsx.');
    return s;
  };
  let at = null, start = 0, head = [];
  for (let i = 0; i < Math.min(rows.length, 10) && !at; i++) {
    at = columns(rows[i].map((v) => (v instanceof Date ? '' : String(v ?? '').trim())));
    if (at) { start = i + 1; head = rows[i].map((v) => String(v ?? '').normalize('NFKC').trim()); }
  }
  if (!at) {
    if (rows.some((r) => r.filter((v) => String(v ?? '').trim()).length > 2)) {
      throw new FileError('لم أجد صف العناوين. اكتب فوق الأعمدة «الاسم» و«الصف».');
    }
    at = { name: 0, class: 1, section: -1 };
  }
  // بعض الكشوف تكرر صف العناوين فوق كل صف
  const repeated = (r) => at && head[at.name] !== undefined && text(r[at.name]) === head[at.name] && text(r[at.class >= 0 ? at.class : at.section]) === head[at.class >= 0 ? at.class : at.section];
  const out = rows.slice(start).filter((r) => !repeated(r)).map((r) => ({
    name: text(r[at.name]),
    class: [at.class, at.section].filter((i) => i >= 0).map((i) => text(r[i])).filter(Boolean).join(' '),
  })).filter((x) => x.name && x.class);
  if (out.filter((x) => /^[0-9٠-٩\s.\/-]+$/.test(x.name)).length > out.length / 2) {
    throw new FileError('عمود الاسم يحتوي أرقاماً. تأكد أن عنوانه «الاسم» وأن الأرقام الشخصية في عمود آخر.');
  }
  return out;
}

export const duplicates = (list) => list.length - new Set(list.map((x) => x.name + '|' + x.class)).size;

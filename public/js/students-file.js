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

/** يحدد عمودي الاسم والصف من صف العناوين، وإلا فالعمودان الأولان */
export function toStudents(rows) {
  const text = (v) => String(v ?? '').trim();
  const head = (rows[0] ?? []).map(text);
  const nameAt = head.findIndex((h) => h.includes('الاسم') || h.includes('اسم'));
  const classAt = head.findIndex((h) => h.includes('الصف') || h.includes('الشعبة'));
  const hasHeader = nameAt >= 0 && classAt >= 0;
  return rows
    .slice(hasHeader ? 1 : 0)
    .map((r) => ({ name: text(r[hasHeader ? nameAt : 0]), class: text(r[hasHeader ? classAt : 1]) }))
    .filter((x) => x.name && x.class);
}

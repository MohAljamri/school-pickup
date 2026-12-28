import { $, api, el, empty, errorText } from './common.js';
import { decodeCsv, duplicates, parseCsv, toStudents } from './students-file.js';
import { expired, signIn } from './staff.js';

await signIn({ roles: ['admin'], needName: false });

let noteTimer;
function note(text, kind = 'ok') {
  $('msg').textContent = text;
  $('msg').className = 'note toast ' + kind;
  $('msg').hidden = false;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { $('msg').hidden = true; }, 6000);
}
async function call(method, path, body) {
  const r = await api(method, path, body);
  if (!r.ok && !expired(r)) note(errorText(r.data), 'err');
  return r;
}

// ---- التبويبات ----
const loaders = { service: loadService, people: loadPeople, today: loadToday, stats: loadStats, settings: loadSettings };
function open(tab) {
  document.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
  document.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === tab));
  loaders[tab]();
}
document.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => open(b.dataset.tab); });

// ---- الخدمة والرابط ----
const link = location.origin + '/';
$('link').textContent = link;
const qr = window.qrcode(0, 'M');
qr.addData(link);
qr.make();
$('qr').src = qr.createDataURL(8, 0);
$('copy').onclick = async () => { await navigator.clipboard.writeText(link).catch(() => {}); note('نُسخ الرابط'); };
$('print').onclick = () => window.print();

async function loadService() {
  const s = (await call('GET', '/api/state')).data;
  $('state').textContent = s.open ? 'تعمل وتستقبل الطلبات' : 'متوقفة';
  $('lamp').className = 'lamp' + (s.open ? ' on' : '');
  $('poster-school').textContent = s.school;
  $('toggle').textContent = s.open ? 'إيقاف الخدمة' : 'تشغيل الخدمة';
  $('toggle').className = s.open ? 'big danger' : 'big sun';
  $('toggle').onclick = async () => { await call('POST', '/api/admin/service', { on: !s.open }); loadService(); };
}

// ---- الطلبة والموظفون ----
let students = [];
async function loadPeople() {
  const r = await call('GET', '/api/admin/staff');
  if (!r.ok) return;
  $('staff').value = r.data.names.join('\n');
  $('count').textContent = `المسجَّلون الآن: ${r.data.students}`;
}
$('save-staff').onclick = async () => {
  const r = await call('PUT', '/api/admin/staff', { names: $('staff').value.split('\n') });
  if (r.ok) { note(`حُفظت أسماء الموظفين: ${r.data.count}`); loadPeople(); }
};
$('file').onchange = async () => {
  const file = $('file').files[0];
  students = [];
  $('import').disabled = true;
  if (!file) return;
  try {
    let rows;
    if (/\.csv$/i.test(file.name)) rows = parseCsv(decodeCsv(await file.arrayBuffer()));
    else {
      const result = await window.readXlsxFile(file);
      rows = Array.isArray(result[0]) ? result : result[0].data; // الإصدار 9 يعيد قائمة أوراق
    }
    students = toStudents(rows);
  } catch (e) {
    console.error(e);
    return void ($('preview').textContent = e.name === 'FileError' ? e.message : 'تعذّرت قراءة الملف. احفظه بصيغة xlsx أو CSV.');
  }
  const classes = new Set(students.map((s) => s.class));
  const repeated = duplicates(students);
  $('preview').replaceChildren(
    el('b', '', `عدد الطلبة في الملف: ${students.length} · عدد الصفوف: ${classes.size}`),
    ...students.slice(0, 5).map((s) => el('span', 'muted', `\n${s.name} — ${s.class}`, { style: 'display:block' })),
    repeated ? el('span', 'badge warn', `صفوف مكررة بالاسم والصف: ${repeated}`) : '');
  $('import').disabled = !students.length;
};
$('import').onclick = async () => {
  const mode = $('replace').checked ? 'replace' : 'append';
  if (mode === 'replace' && !confirm(`ستُستبدل قائمة الطلاب كلها بقائمة الملف (${students.length}). متابعة؟`)) return;
  $('import').disabled = true;
  let added = 0;
  for (let i = 0; i < students.length; i += 200) {
    const r = await call('POST', '/api/admin/students', { rows: students.slice(i, i + 200), mode, first: i === 0 });
    if (!r.ok) $('import').disabled = false;
    if (!r.ok) return note(`توقف الاستيراد عند ${added}. أعد المحاولة مع «استبدال».`, 'err');
    added += r.data.added;
    $('preview').textContent = `جارٍ الاستيراد… ${added} من ${students.length}`;
  }
  note(`تم الاستيراد. عدد الطلبة: ${added}`);
  $('preview').textContent = '';
  $('file').value = '';
  loadPeople();
};

// ---- طلبات اليوم ----
const STATUS = { new: 'ينتظر', hold: 'متوقف', out: 'خرج', handed: 'سُلِّم', cancelled: 'أُلغي' };
async function loadToday() {
  const r = await call('GET', '/api/admin/today?q=' + encodeURIComponent($('today-q').value.trim()));
  if (!r.ok) return;
  $('today').replaceChildren(...(r.data.items.length ? r.data.items.map((x) => el('div', 'item', null, {},
    el('div', '', null, {},
      el('b', '', x.student),
      el('small', '', `${x.class} · ${x.code} · طُلب ${x.createdAt}${x.outAt ? ' · خرج ' + x.outAt + ' (' + (x.outBy ?? '') + ')' : ''}${x.handedAt ? ' · سُلِّم ' + x.handedAt : ''}`),
      el('small', '', `المستلم: ${x.receiver}${x.phone ? ' · ' + x.phone : ''}${x.manualBy ? ' · يدوي: ' + x.manualBy : ''}`)),
    el('div', 'row', null, {},
      el('span', 'badge', STATUS[x.status]),
      ['new', 'hold', 'out'].includes(x.status) ? el('button', 'danger', 'إلغاء الطلب', {
        type: 'button',
        onclick: async () => {
          if (!confirm(`إلغاء الطلب ${x.code} بكل طلبته؟`)) return;
          await call('POST', '/api/admin/cancel', { requestId: x.requestId });
          loadToday();
        },
      }) : null))) : [empty('لا توجد طلبات اليوم')]));
}
let searchTimer;
$('today-q').oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadToday, 300); };

// ---- الإحصائيات ----
const localDate = new Date().toLocaleDateString('en-CA');
$('from').value = $('to').value = localDate;
async function loadStats() {
  const r = await call('GET', `/api/admin/stats?from=${$('from').value}&to=${$('to').value}`);
  if (!r.ok) return;
  const most = Math.max(1, ...r.data.rows.map((x) => x.total));
  const row = (x, label) => {
    const tr = el('tr', '', null, {}, ...[label ?? x.class, x.total, x.viaRequest, x.manual, x.handed, x.pending, x.avgWaitMin ?? '—'].map((v) => el(label ? 'th' : 'td', '', String(v))));
    if (!label) {
      const bar = el('i', 'bar');
      bar.style.width = (x.total / most) * 100 + '%';
      tr.children[1].append(bar);
    }
    return tr;
  };
  $('stats').replaceChildren(...r.data.rows.map((x) => row(x)), row(r.data.total, 'المجموع'));
}
$('load-stats').onclick = loadStats;

// ---- الإعدادات ----
async function loadSettings() {
  const r = await call('GET', '/api/admin/settings');
  if (!r.ok) return;
  for (const f of $('settings').elements) {
    if (!f.name) continue;
    if (f.type === 'checkbox') f.checked = !!r.data[f.name];
    else f.value = r.data[f.name] ?? '';
  }
}
$('settings').onsubmit = async (ev) => {
  ev.preventDefault();
  const body = Object.fromEntries(new FormData($('settings')));
  body.peak_mode = $('settings').elements.peak_mode.checked;
  if ((await call('PUT', '/api/admin/settings', body)).ok) note('حُفظت الإعدادات');
};
$('here').onclick = () => navigator.geolocation.getCurrentPosition(
  (p) => { $('school_lat').value = p.coords.latitude.toFixed(7); $('school_lng').value = p.coords.longitude.toFixed(7); note(`حُدِّد الموقع بدقة ${Math.round(p.coords.accuracy)} م. اضغط «حفظ الإعدادات».`); },
  () => note('تعذّر تحديد موقعك. اكتب الإحداثيات يدوياً.', 'err'), { enableHighAccuracy: true, timeout: 10000 });
$('codes').onsubmit = async (ev) => {
  ev.preventDefault();
  if ((await call('PUT', '/api/admin/codes', { role: $('role').value, code: $('new-code').value })).ok) {
    note('تغيّر الرمز');
    $('new-code').value = '';
  }
};

open('service');

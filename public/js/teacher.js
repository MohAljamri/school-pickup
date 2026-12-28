import { $, api, el, empty, errorText, icon, poll, sounder, sync } from './common.js';
import { expired, signIn } from './staff.js';

await signIn({ roles: ['teacher', 'admin'], needName: true });
const ring = sounder($('sound'));
const STATUS = { new: ['ينتظر', 'warn'], hold: ['متوقف مؤقتاً', 'warn'], out: ['خرج', 'ok'], handed: ['سُلِّم', 'ok'] };
const BADGE = { near: ['قريب', 'ok'], late: ['متأخر', 'warn'] };

let classes = [];
async function loadClasses(waiting = {}) {
  if (!classes.length) classes = (await api('GET', '/api/teacher/classes')).data.classes ?? [];
  const current = $('cls').value || localStorage.getItem('class') || classes[0] || '';
  $('cls').replaceChildren(...classes.map((c) => el('option', '', waiting[c] ? `${c} (${waiting[c]} ينتظر)` : c, { value: c })));
  if (classes.includes(current)) $('cls').value = current;
}
await loadClasses();

function show(data) {
  $('msg').textContent = errorText(data);
  $('msg').hidden = false;
  setTimeout(() => { $('msg').hidden = true; }, 5000);
}
async function act(what, body) {
  const r = await api('POST', '/api/teacher/' + what, body);
  if (!r.ok && !expired(r)) show(r.data);
  refresh();
  return r;
}

function card(s) {
  const open = s.status === 'new' || s.status === 'hold';
  const wait = open ? `، ينتظر ${Math.floor(s.waitSec / 60)} د` : '';
  const out = s.outAt ? `، خرج ${s.outAt}${s.outBy ? ' (' + s.outBy + ')' : ''}` : '';
  const node = el('div', 'item', null, {},
    el('div', 'who-row', null, {},
      el('span', 'avatar', s.student.trim()[0]),
      el('div', '', null, {}, el('b', '', s.student), el('small', '', `طُلب ${s.requestedAt}${wait}${out}`), s.note && s.status === 'hold' ? el('small', '', s.note) : null)),
    el('div', 'row', null, {},
      el('span', 'badge ' + STATUS[s.status][1], STATUS[s.status][0]),
      BADGE[s.badge] && open ? el('span', 'badge ' + BADGE[s.badge][1], BADGE[s.badge][0]) : null,
      s.status === 'new' ? el('button', 'sec', null, { type: 'button', onclick: () => askHold(s.rsid), ariaLabel: 'إيقاف مؤقت', title: 'إيقاف مؤقت' }, icon('pause')) : null,
      open ? el('button', 'sun', null, { type: 'button', onclick: () => act('out', { rsid: s.rsid }) }, icon('walk'), 'خرج') : null,
      s.undoLeft > 0 ? el('button', 'sec', `تراجع (${s.undoLeft})`, { type: 'button', onclick: () => act('undo', { rsid: s.rsid }) }) : null));
  node.dataset.status = s.status;
  return node;
}

function askHold(rsid) {
  $('note').value = '';
  $('hold').returnValue = '';
  $('hold').onclose = () => { if ($('hold').returnValue === 'ok') act('hold', { rsid, note: $('note').value }); };
  $('hold').showModal();
}

// تُطلب القائمة كاملة كل دقيقة، وما بينها لا تُقرأ إلا إن تغيّر شيء
let seen = { cls: '', v: '' }, fullAt = 0, wait = 5, undoing = false;
const refresh = poll(async () => {
  const cls = $('cls').value;
  const due = Date.now() - fullAt >= 60000 || seen.cls !== cls;
  // عدّ الصفوف مع القراءة الدورية وحدها؛ والتراجع يحتاج عدّاً تنازلياً فيُقرأ كل مرة
  const since = due || undoing ? '' : `&v=${seen.v}`;
  const r = await api('GET', `/api/teacher?counts=${due ? 1 : 0}&class=${encodeURIComponent(cls)}${since}`);
  if (expired(r)) return null;
  if (!r.ok) { show(r.data); return 15; }
  const d = r.data;
  if (d.unchanged) return wait;
  $('closed').hidden = d.open;
  $('manual-open').hidden = !d.open;
  if (cls !== $('cls').value) return 1;
  seen = { cls, v: d.v };
  wait = d.next;
  if (due) fullAt = Date.now();
  undoing = d.items.some((s) => s.undoLeft > 0);
  if (d.waiting) await loadClasses(d.waiting);
  const order = { new: 0, hold: 1, out: 2, handed: 3 };
  const items = d.items.sort((a, b) => order[a.status] - order[b.status]);
  sync($('list'), items, {
    key: (s) => s.rsid,
    build: card,
    sig: (s) => JSON.stringify({ ...s, waitSec: Math.floor(s.waitSec / 60) }),
    none: () => empty('لا طلبات لهذا الصف الآن'),
  });
  ring(items.filter((s) => s.status === 'new').map((s) => s.rsid));
  return d.next;
});

$('cls').onchange = () => { localStorage.setItem('class', $('cls').value); $('manual').hidden = true; refresh(); };

$('manual-open').onclick = async () => {
  if (!$('manual').hidden) return ($('manual').hidden = true);
  const r = await api('GET', '/api/teacher/students?class=' + encodeURIComponent($('cls').value));
  $('m-student').replaceChildren(el('option', '', 'اختر الطالب', { value: '' }),
    ...(r.data.students ?? []).map((s) => el('option', '', s.busy ? `${s.name} (له طلب مفتوح)` : s.name, { value: s.id, disabled: s.busy })));
  $('manual').hidden = false;
};
$('manual').onsubmit = async (ev) => {
  ev.preventDefault();
  const r = await act('manual', { studentId: Number($('m-student').value), receiver: $('m-receiver').value, by: $('m-by').value });
  if (r.ok) { $('manual').reset(); $('manual').hidden = true; }
};

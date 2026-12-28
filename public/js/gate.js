import { $, api, el, empty, errorText, icon, poll, sounder, sync } from './common.js';
import { expired, signIn } from './staff.js';

await signIn({ roles: ['gate', 'admin'], needName: true });
const ring = sounder($('sound'));
const STATUS = { new: ['لم يخرج', ''], hold: ['متوقف مؤقتاً', 'warn'], out: ['ينتظر الاستلام', 'ok'], handed: ['سُلِّم', 'ok'] };

let asking = 0, failed = '';
let seen = '', fullAt = 0, wait = 5;
const refresh = poll(async () => {
  const q = $('q').value.trim();
  // البحث يُقرأ كاملاً؛ وبدونه لا تُقرأ القائمة إلا إن تغيّر شيء أو مضى نصف دقيقة
  const due = q || Date.now() - fullAt >= 30000;
  const r = await api('GET', '/api/gate?q=' + encodeURIComponent(q) + (due ? '' : '&v=' + seen));
  if (expired(r)) return null;
  if (!r.ok) { $('msg').textContent = errorText(r.data); $('msg').hidden = false; return 15; }
  if (q !== $('q').value.trim()) return 1;
  const d = r.data;
  $('msg').textContent = failed;
  $('msg').hidden = !failed;
  if (d.unchanged) return wait;
  wait = d.next;
  seen = q ? '' : d.v;
  fullAt = q ? 0 : Date.now();
  $('closed').hidden = d.open;
  $('peak').hidden = d.confirm;
  sync($('list'), d.items, {
    key: (s) => s.rsid,
    sig: (s) => JSON.stringify([s, d.confirm, asking === s.rsid]),
    none: () => empty(q ? 'لا توجد نتيجة اليوم' : 'لا أحد ينتظر الآن'),
    build: (s) => {
      const node = el('div', 'item', null, {},
        el('div', 'who-row', null, {},
          el('span', 'avatar', s.student.trim()[0]),
          el('div', '', null, {},
            el('b', '', s.student),
            el('small', '', `${s.class} · ${s.code}${s.outAt ? ' · خرج ' + s.outAt : ''}${s.outBy ? ' (' + s.outBy + ')' : ''}`),
            el('div', 'receiver', null, {}, el('span', '', 'المستلم:'), s.receiver))),
        el('div', 'row', null, {},
          el('span', 'badge ' + STATUS[s.status][1], STATUS[s.status][0]),
          d.confirm && s.status === 'out' ? el('button', asking === s.rsid ? 'sun' : 'sec', null, {
            type: 'button',
            onclick: async (ev) => {
              const button = ev.currentTarget;
              // خطوتان: لا يوجد تراجع عن التسليم
              if (asking !== s.rsid) { asking = s.rsid; button.replaceChildren(icon('check'), 'تأكيد: سلّمته'); button.className = 'sun'; return; }
              asking = 0;
              button.disabled = true;
              button.classList.add('busy');
              const done = await api('POST', '/api/gate/handed', { rsid: s.rsid });
              failed = done.ok ? '' : errorText(done.data);
              if (failed) setTimeout(() => { failed = ''; }, 5000);
              refresh();
            },
          }, icon(asking === s.rsid ? 'check' : 'hand'), asking === s.rsid ? 'تأكيد: سلّمته' : 'تم التسليم') : null));
      node.dataset.status = s.status;
      return node;
    },
  });
  if (!q) ring(d.items.filter((s) => s.status === 'out').map((s) => s.rsid));
  return d.next;
});

let timer;
$('q').oninput = () => { clearTimeout(timer); timer = setTimeout(refresh, 300); };

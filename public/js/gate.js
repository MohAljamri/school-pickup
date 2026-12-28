import { $, api, el, errorText, poll, sounder } from './common.js';
import { expired, signIn } from './staff.js';

await signIn({ roles: ['gate', 'admin'], needName: true });
const ring = sounder($('sound'));
const STATUS = { new: ['لم يخرج', ''], hold: ['متوقف مؤقتاً', 'warn'], out: ['ينتظر الاستلام', 'ok'], handed: ['سُلِّم', 'ok'] };

let asking = 0, failed = '';
const refresh = poll(async () => {
  const q = $('q').value.trim();
  const r = await api('GET', '/api/gate?q=' + encodeURIComponent(q));
  if (expired(r)) return null;
  if (!r.ok) { $('msg').textContent = errorText(r.data); $('msg').hidden = false; return 15; }
  if (q !== $('q').value.trim()) return 1;
  const d = r.data;
  $('msg').textContent = failed;
  $('msg').hidden = !failed;
  $('closed').hidden = d.open;
  $('peak').hidden = d.confirm;
  $('list').replaceChildren(...(d.items.length ? d.items.map((s) => el('div', 'item', null, {},
    el('div', '', null, {},
      el('b', '', s.student),
      el('small', '', `${s.class} · ${s.code}${s.outAt ? ' · خرج ' + s.outAt : ''}${s.outBy ? ' (' + s.outBy + ')' : ''}`),
      el('small', '', 'المستلم: ' + s.receiver)),
    el('div', 'row', null, {},
      el('span', 'badge ' + STATUS[s.status][1], STATUS[s.status][0]),
      d.confirm && s.status === 'out' ? el('button', asking === s.rsid ? '' : 'sec', asking === s.rsid ? 'تأكيد: سلّمته' : 'تم التسليم', {
        type: 'button',
        onclick: async (ev) => {
          // خطوتان: لا يوجد تراجع عن التسليم
          if (asking !== s.rsid) { asking = s.rsid; ev.target.textContent = 'تأكيد: سلّمته'; ev.target.className = ''; return; }
          asking = 0;
          ev.target.disabled = true;
          const done = await api('POST', '/api/gate/handed', { rsid: s.rsid });
          failed = done.ok ? '' : errorText(done.data);
          if (failed) setTimeout(() => { failed = ''; }, 5000);
          refresh();
        },
      }) : null))) : [el('p', 'muted', q ? 'لا توجد نتيجة اليوم.' : 'لا أحد ينتظر الآن.')]));
  if (!q) ring(d.items.filter((s) => s.status === 'out').map((s) => s.rsid));
  return d.next;
});

let timer;
$('q').oninput = () => { clearTimeout(timer); timer = setTimeout(refresh, 300); };

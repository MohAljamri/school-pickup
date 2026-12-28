import { $, api, el, errorText, icon, poll, sync } from './common.js';

const token = new URLSearchParams(location.search).get('t') ?? '';
const base = '/api/track/' + encodeURIComponent(token);
const STOPS = [['send', 'وصل طلبك'], ['walk', 'خرج من الصف'], ['check', 'صار معك']];
const AT = { new: 0, hold: 0, out: 1, handed: 2, cancelled: 0 };
let asking = 0;

/** يبني بطاقة الطالب مرة واحدة؛ التحديث يغيّر حالتها في مكانها حتى يتحرك المسار */
function pass(s) {
  const node = el('section', 'pass', null, {},
    el('h2', '', s.name),
    el('small', ''),
    el('div', 'path', null, {},
      el('div', 'rail', null, {}, el('i', '')),
      ...STOPS.map(([name, label]) => el('div', 'stop', null, {}, el('span', 'dot', null, {}, icon(name)), el('span', '', label)))),
    el('div', ''));
  return node;
}

function paint(node, s) {
  const [, info, path, actions] = node.children;
  const at = AT[s.status];
  info.textContent = s.status === 'hold' ? 'متوقف مؤقتاً، وسيخرج قريباً'
    : s.status === 'cancelled' ? 'أُلغي الطلب'
    : s.outAt ? `خرج ${s.outAt}${s.outBy ? ' مع ' + s.outBy : ''}` : 'ننتظر المعلم';
  path.classList.toggle('off', s.status === 'cancelled');
  [...path.querySelectorAll('.stop')].forEach((stop, i) => {
    stop.classList.toggle('done', i < at || s.status === 'handed' || (i === 0 && s.status !== 'cancelled'));
    stop.classList.toggle('now', i === at && s.status !== 'handed' && s.status !== 'cancelled' && !(i === 0 && s.status === 'out'));
  });
  // إطار واحد بعد الإدراج حتى يتحرك الخط من الصفر
  requestAnimationFrame(() => requestAnimationFrame(() => path.style.setProperty('--p', at / 2)));
  if (!s.canConfirm) return actions.replaceChildren();
  const sure = asking === s.rsid;
  actions.replaceChildren(el('button', sure ? 'sun block big' : 'sec block', null, {
    type: 'button',
    onclick: async (ev) => {
      // خطوتان حتى لا يُضغط بالخطأ
      if (asking !== s.rsid) { asking = s.rsid; return paint(node, s); }
      asking = 0;
      ev.currentTarget.classList.add('busy');
      await api('POST', base + '/confirm', { rsid: s.rsid });
      refresh();
    },
  }, icon(sure ? 'check' : 'hand'), sure ? 'نعم، هو معي الآن' : 'وصل إليّ'));
}

const refresh = poll(async () => {
  const r = await api('GET', base);
  if (r.status === 404) { $('banner').textContent = 'الرابط غير صحيح أو انتهت مدته.'; return null; }
  if (!r.ok) { $('banner').textContent = errorText(r.data); return 30; }
  const d = r.data;
  $('school').textContent = d.school;
  $('sub').replaceChildren('الطلب ', el('span', 'code', d.code), `، أُرسل ${d.createdAt}`);
  const delayed = d.delayLeft > 0 && !d.cancelled;
  const complete = d.next === null && !d.cancelled;
  const [glyph, text, kind] = d.cancelled ? ['x', 'ألغت الإدارة هذا الطلب. راجعها إن لزم.', 'err']
    : delayed ? ['pause', `سيظهر طلبك للمعلم بعد ${Math.ceil(d.delayLeft / 60)} دقيقة تقريباً.`, 'warn']
    : complete ? ['check', 'اكتمل التسليم. في أمان الله.', 'ok']
    : ['door', `استلم من: ${d.point}`, ''];
  $('banner').className = 'note hero-line ' + kind;
  $('banner').replaceChildren(icon(glyph), el('span', '', text));
  $('arrive').hidden = !delayed;
  $('seal').hidden = !complete;
  $('list').querySelectorAll(':scope > [data-key]').forEach((node) => {
    const s = d.students.find((x) => String(x.rsid) === node.dataset.key);
    if (s) paint(node, s);
  });
  sync($('list'), d.students, {
    key: (s) => s.rsid,
    sig: () => '',
    build: (s) => { const node = pass(s); paint(node, s); return node; },
  });
  return d.next;
});

$('arrive-b').onclick = () => {
  $('arrive-m').textContent = 'جارٍ تحديد موقعك…';
  navigator.geolocation.getCurrentPosition(async (p) => {
    const pos = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, age: Math.max(0, (Date.now() - p.timestamp) / 1000) };
    const r = await api('POST', base + '/arrived', { pos });
    $('arrive-m').textContent = r.data.released ? 'تم. ظهر طلبك للمعلم.' : 'لم يظهر أنك قرب المدرسة بعد.';
    refresh();
  }, () => { $('arrive-m').textContent = 'تعذّر تحديد موقعك.'; }, { enableHighAccuracy: true, maximumAge: 0, timeout: 9000 });
};

$('copy').onclick = async () => {
  await navigator.clipboard.writeText(location.href).catch(() => {});
  $('copy').textContent = 'نُسخ الرابط';
};

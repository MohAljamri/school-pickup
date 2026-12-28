import { $, api, el, errorText, poll } from './common.js';

const token = new URLSearchParams(location.search).get('t') ?? '';
const base = '/api/track/' + encodeURIComponent(token);
const LABEL = { new: ['بانتظار المعلم', ''], hold: ['متوقف مؤقتاً', 'warn'], out: ['خرج من الصف', 'ok'], handed: ['تم التسليم', 'ok'], cancelled: ['أُلغي', 'warn'] };
let asking = 0;

const refresh = poll(async () => {
  const r = await api('GET', base);
  if (r.status === 404) { $('banner').textContent = 'الرابط غير صحيح أو انتهت مدته.'; return null; }
  if (!r.ok) { $('banner').textContent = errorText(r.data); return 30; }
  const d = r.data;
  $('school').textContent = d.school;
  $('sub').textContent = `الطلب ${d.code} · أُرسل ${d.createdAt}`;
  const delayed = d.delayLeft > 0 && !d.cancelled;
  const banner = d.cancelled ? ['ألغت الإدارة هذا الطلب. راجعها إن لزم.', 'err']
    : delayed ? [`سيظهر طلبك للمعلم بعد ${Math.ceil(d.delayLeft / 60)} دقيقة تقريباً.`, 'warn']
    : d.next === null ? ['اكتمل التسليم. شكراً لكم.', 'ok']
    : [`استلم من: ${d.point}`, ''];
  $('banner').textContent = banner[0];
  $('banner').className = 'note ' + banner[1];
  $('arrive').hidden = !delayed;
  $('list').replaceChildren(...d.students.map((s) => el('div', 'item', null, {},
    el('div', '', null, {}, el('b', '', s.name), el('small', '', s.outAt ? `خرج ${s.outAt}${s.outBy ? ' · ' + s.outBy : ''}` : '')),
    el('span', 'badge ' + LABEL[s.status][1], LABEL[s.status][0]),
    s.canConfirm ? el('button', asking === s.rsid ? '' : 'sec', asking === s.rsid ? 'نعم، هو معي الآن' : 'وصل إليّ الطالب', {
      type: 'button',
      onclick: async (ev) => {
        // خطوتان حتى لا يُضغط بالخطأ
        if (asking !== s.rsid) { asking = s.rsid; ev.target.textContent = 'نعم، هو معي الآن'; ev.target.className = ''; return; }
        asking = 0;
        await api('POST', base + '/confirm', { rsid: s.rsid });
        refresh();
      },
    }) : null)));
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

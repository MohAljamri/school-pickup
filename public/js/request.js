import { $, api, el, errorText, icon, sync } from './common.js';

const picked = new Map();
let state, position = null, skipGeo = false, seq = 0, timer;

const state0 = await api('GET', '/api/state');
if (state0.ok && !state0.data.setup) location.replace('/setup');
state = state0.data;
if (state.school) $('school').textContent = state.school;
$('closed').hidden = state.open === true;
$('form').hidden = state.open !== true;
if (!state0.ok) $('closed').textContent = errorText(state0.data);

const fail = (id, msg) => { $(id + '-e').textContent = msg || ''; $(id + '-e').hidden = !msg; };

try {
  const me = JSON.parse(localStorage.getItem('me') || 'null');
  if (me) { $('name').value = me.n; $('phone').value = me.p; $('remember').checked = true; }
} catch { /* تخزين معطّل */ }

// ---- اختيار الطلبة ----
function paintChosen() {
  sync($('chosen'), [...picked.values()], {
    key: (s) => s.id,
    build: (s) => el('div', 'item', null, {},
      el('div', 'who-row', null, {}, el('span', 'avatar', s.name.trim()[0]), el('div', '', null, {}, el('b', '', s.name), el('small', '', s.class))),
      el('button', 'sec', null, { type: 'button', ariaLabel: `إزالة ${s.name}`, onclick: () => { picked.delete(s.id); paintChosen(); } }, icon('x'))),
  });
  $('send').textContent = picked.size ? `إرسال الطلب (${picked.size})` : 'إرسال الطلب';
}

$('q').addEventListener('input', () => {
  clearTimeout(timer);
  const q = $('q').value.trim(), mine = ++seq;
  if (q.length < 3) return $('results').replaceChildren();
  timer = setTimeout(async () => {
    const r = await api('POST', '/api/search', { q });
    if (mine !== seq) return;
    const list = r.data.students ?? [];
    if (!r.ok || !list.length) return $('results').replaceChildren(el('p', 'muted', r.ok ? 'لا توجد نتيجة. اكتب اسم الطالب لا رقمه.' : errorText(r.data)));
    $('results').replaceChildren(...list.map((s) => el('button', 'sec chip-add', null, {
      type: 'button',
      disabled: picked.has(s.id),
      onclick: () => { picked.set(s.id, s); paintChosen(); fail('students'); $('q').value = ''; $('results').replaceChildren(); },
    }, el('span', '', `${s.name}، ${s.class}`), icon('plus'))), list.length === 8 ? el('p', 'muted', 'تظهر أول 8 نتائج. أكمل كتابة الاسم إن لم تجده.') : '');
  }, 300);
});

// ---- الموقع ----
function geoMessage(title, detail, button) {
  $('geo-t').textContent = title;
  $('geo-d').textContent = detail;
  $('geo-b').hidden = !button;
}
const locate = () => new Promise((done) => {
  if (!navigator.geolocation) return done(null);
  navigator.geolocation.getCurrentPosition((p) => done(p), () => done(null), { enableHighAccuracy: true, maximumAge: 0, timeout: 9000 });
});
async function askPosition() {
  geoMessage('جارٍ تحديد موقعك…', '', false);
  position = await locate();
  if (position) geoMessage('تم تحديد موقعك', 'سنتحقق من قربك من المدرسة عند الإرسال.', false);
  else geoMessage('تعذّر تحديد موقعك', 'فعّل خدمة الموقع وإذن المتصفح ثم أعد المحاولة.', true);
  return position;
}
if (state.geo) {
  $('geo').hidden = false;
  geoMessage('الموقع يسرّع طلبك', 'إن كنت قرب المدرسة يظهر طلبك للمعلم فوراً.', true);
  // لا يُطلب الإذن عند الفتح؛ يُحدَّد تلقائياً فقط إن سبق السماح
  navigator.permissions?.query({ name: 'geolocation' }).then((p) => { if (p.state === 'granted') askPosition(); }).catch(() => {});
}
$('geo-b').onclick = askPosition;
$('remind-on').onclick = async () => { if (await askPosition()) send(); };
$('remind-skip').onclick = () => { skipGeo = true; send(); };

// ---- الإرسال ----
async function send() {
  $('remind').hidden = true;
  fail('top');
  const name = $('name').value.trim(), phone = $('phone').value.trim();
  if ($('remember').checked) localStorage.setItem('me', JSON.stringify({ n: name, p: phone })); else localStorage.removeItem('me');
  $('send').disabled = true;
  $('send').classList.add('busy');
  let pos = null;
  if (state.geo && position) {
    position = (await locate()) ?? position;
    pos = { lat: position.coords.latitude, lng: position.coords.longitude, acc: position.coords.accuracy, age: Math.max(0, (Date.now() - position.timestamp) / 1000) };
  }
  const r = await api('POST', '/api/request', { name, phone, studentIds: [...picked.keys()], pos });
  $('send').disabled = false;
  $('send').classList.remove('busy');
  if (r.ok) return void (location.href = '/track?t=' + encodeURIComponent(r.data.token));
  const e = r.data.error;
  const msg = errorText(r.data) + (e === 'duplicate' && r.data.student ? `: ${r.data.student}. راجع الإدارة إن لم تكن أنت من طلبه.` : '');
  fail(e === 'name' ? 'name' : e === 'phone' ? 'phone' : ['students', 'toomany', 'duplicate'].includes(e) ? 'students' : 'top', msg);
}

$('form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const okName = $('name').value.trim().length >= 3;
  const okPhone = $('phone').value.replace(/[^0-9٠-٩۰-۹]/g, '').length >= 8;
  fail('name', okName ? '' : errorText({ error: 'name' }));
  fail('phone', okPhone ? '' : errorText({ error: 'phone' }));
  fail('students', picked.size ? '' : errorText({ error: 'students' }));
  if (!okName || !okPhone || !picked.size) return ($(!okName ? 'name' : !okPhone ? 'phone' : 'q').focus());
  if (state.geo && !position && !skipGeo) {
    $('remind-d').textContent = `دون الموقع قد يتأخر ظهور طلبك للمعلم ${state.delayMin} دقائق، أو يُرفض.`;
    $('remind').hidden = false;
    return $('remind').scrollIntoView({ block: 'center' });
  }
  send();
});

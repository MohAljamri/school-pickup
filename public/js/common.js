export const $ = (id) => document.getElementById(id);

/** عنصر بنص (textContent دائماً، فلا يُفسَّر أي اسم كـ HTML) وخصائص وأبناء */
export function el(tag, cls, text, props = {}, ...children) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  Object.assign(e, props);
  e.append(...children.filter(Boolean));
  return e;
}

const ICONS = {
  bell: 'M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9M10 20a2.2 2.2 0 0 0 4 0',
  mute: 'M8.6 4.6A6 6 0 0 1 18 9c0 3 .6 5 1.2 6.2M16 16.5H3.500S6 15 6 9M10 20a2.200 2.2 0 0 0 4 0M3 3l18 18',
  check: 'M4.5 12.500l5 5L19.500 7',
  plus: 'M12 5v14M5 12h14',
  x: 'M6 6l12 12M18 6L6 18',
  send: 'M5 12l15-7-5 15-3-6z',
  walk: 'M13 5.5a1.5 1.5 0 1 0 0-.01M10 21l2-6-2.5-2.5 1-4.500 3 2.500 3 1M9 9l-3 2v3M13.500 15l2 6',
  hand: 'M7 12V6.500a1.500 1.500 0 0 1 3 0V11V4.500a1.500 1.500 0 0 1 3 0V11V5.500a1.500 1.500 0 0 1 3 0V13V8.500a1.500 1.500 0 0 1 3 0V14c0 4-3 7-7 7-3 0-4.500-1.500-7-5.500-1-1.700 1-3 2.500-1z',
  door: 'M5 21V11a7 7 0 0 1 14 0v10M3 21h18M15 14v.010',
  pause: 'M9 6v12M15 6v12',
};

export function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'i');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

export const empty = (text, name = 'door') => el('div', 'empty', null, {}, icon(name), el('span', '', text));

/**
 * يحدّث القائمة في مكانها: ما لم يتغير يبقى، والجديد يدخل بحركة، والمزال يخرج بحركة.
 * build(item) يعيد عنصر الصف؛ sig(item) يحدد متى يُعاد رسم محتواه.
 */
export function sync(box, items, { key, build, sig = JSON.stringify, none }) {
  const have = new Map([...box.children].filter((n) => n.dataset.key && !n.classList.contains('leave')).map((n) => [n.dataset.key, n]));
  box.querySelector(':scope > .empty')?.remove();
  let at = 0, fresh = 0;
  for (const item of items) {
    const k = String(key(item)), s = sig(item);
    let node = have.get(k);
    if (!node) {
      node = build(item);
      node.classList.add('enter');
      node.style.setProperty('--i', fresh++);
    } else if (node.dataset.sig !== s) {
      const next = build(item);
      if (node.dataset.status !== next.dataset.status) node.classList.add('changed');
      if (next.dataset.status) node.dataset.status = next.dataset.status;
      node.replaceChildren(...next.childNodes);
    }
    have.delete(k);
    Object.assign(node.dataset, { key: k, sig: s });
    node.onanimationend = (ev) => { if (ev.target === node && ev.animationName !== 'leave') node.classList.remove('enter', 'changed'); };
    while (box.children[at]?.classList.contains('leave')) at++;
    if (box.children[at] !== node) box.insertBefore(node, box.children[at] ?? null);
    at++;
  }
  for (const node of have.values()) {
    node.classList.remove('enter', 'changed');
    node.classList.add('leave');
    setTimeout(() => node.remove(), 320);
  }
  if (!items.length && none) box.append(none());
}

export async function api(method, path, body) {
  try {
    const res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: 'offline' } };
  }
}

const ERRORS = {
  offline: 'تعذّر الاتصال. تحقق من الإنترنت وأعد المحاولة.',
  closed: 'الخدمة متوقفة حالياً.',
  name: 'اكتب اسم المستلم كاملاً.',
  phone: 'اكتب رقم هاتف صحيحاً (8 أرقام على الأقل).',
  students: 'اختر طالباً واحداً على الأقل من القائمة.',
  toomany: 'العدد كبير في طلب واحد. قسّمهم على طلبين.',
  duplicate: 'يوجد طلب مفتوح اليوم لهذا الطالب',
  geo: 'يجب تفعيل الموقع وأن تكون قرب المدرسة لإرسال الطلب.',
  rate: 'محاولات كثيرة. انتظر قليلاً ثم أعد المحاولة.',
  busy: 'ضغط مؤقت. أعد المحاولة.',
  state: 'تغيّرت الحالة، حُدِّثت القائمة.',
  code: 'الرمز غير صحيح.',
  codes: 'الرموز الثلاثة مختلفة، وكل رمز 6 خانات على الأقل.',
  setup_code: 'رمز الإعداد غير صحيح.',
  setup_code_unset: 'لم يُضبط رمز الإعداد في Cloudflare (8 خانات على الأقل). راجع دليل التثبيت.',
  setup: 'لم يكتمل إعداد التطبيق بعد.',
  done: 'سبق إعداد التطبيق.',
  login: 'سجّل الدخول من جديد.',
  name_required: 'اختر اسمك أولاً.',
  peak: 'وضع الذروة مفعّل: لا يلزم تأكيد التسليم.',
  after_close: 'تجاوزنا وقت الإغلاق. عدّل وقت الإغلاق من الإعدادات إن لزم.',
  coords: 'الإحداثيات غير صحيحة.',
  close_at: 'اكتب وقت الإغلاق بصيغة 12:00.',
  timezone: 'المنطقة الزمنية غير معروفة.',
  range: 'اختر مدى تاريخ صحيحاً (حتى 92 يوماً).',
};
export const errorText = (data) => ERRORS[data?.error] ?? 'تعذّر تنفيذ العملية. راجع القيم وأعد المحاولة.';

/** يستدعي fn دورياً؛ fn تعيد الثواني للمرة القادمة أو null للتوقف. الصفحة المخفية كل 60 ثانية */
export function poll(fn) {
  let timer, running = false, stopped = false;
  async function run() {
    if (running || stopped) return;
    running = true;
    clearTimeout(timer);
    let next = 15;
    try { next = await fn(); } catch (e) { console.error(e); }
    running = false;
    if (next === null) { stopped = true; return; }
    timer = setTimeout(run, (document.hidden ? Math.max(60, next) : next) * 1000);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) run(); });
  run();
  return run;
}

let audio;
function beep() {
  if (!audio || audio.state !== 'running') return;
  for (const [freq, at] of [[880, 0], [1175, 0.18]]) {
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.25, audio.currentTime + at);
    g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + at + 0.16);
    o.connect(g).connect(audio.destination);
    o.start(audio.currentTime + at);
    o.stop(audio.currentTime + at + 0.17);
  }
}

/** زر تشغيل الصوت؛ المتصفح يشترط لمسة قبل أي صوت. يعيد دالة تنبّه عند ظهور معرّف جديد */
export function sounder(button) {
  let on = localStorage.getItem('sound') !== '0', seen = null;
  const paint = () => { button.replaceChildren(icon(on ? 'bell' : 'mute'), on ? 'التنبيه الصوتي مفعّل' : 'التنبيه الصوتي متوقف'); button.setAttribute('aria-pressed', on); };
  const unlock = () => { audio ??= new AudioContext(); audio.resume(); };
  document.addEventListener('pointerdown', unlock, { once: true });
  button.addEventListener('click', () => { on = !on; localStorage.setItem('sound', on ? '1' : '0'); unlock(); paint(); if (on) setTimeout(beep, 100); });
  paint();
  return (ids) => {
    if (on && seen && ids.some((i) => !seen.has(i))) beep();
    seen = new Set(ids);
  };
}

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
  const paint = () => { button.textContent = on ? '🔔 التنبيه الصوتي مفعّل' : '🔕 التنبيه الصوتي متوقف'; button.setAttribute('aria-pressed', on); };
  const unlock = () => { audio ??= new AudioContext(); audio.resume(); };
  document.addEventListener('pointerdown', unlock, { once: true });
  button.addEventListener('click', () => { on = !on; localStorage.setItem('sound', on ? '1' : '0'); unlock(); paint(); if (on) setTimeout(beep, 100); });
  paint();
  return (ids) => {
    if (on && seen && ids.some((i) => !seen.has(i))) beep();
    seen = new Set(ids);
  };
}

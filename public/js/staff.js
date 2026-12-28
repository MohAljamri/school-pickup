import { $, api, el, errorText } from './common.js';

/** شاشة الدخول ثم اختيار الاسم. تعيد بيانات الجلسة عند اكتمالها */
export async function signIn({ roles, needName }) {
  const main = $('main'), box = el('section', 'card'), shell = el('main', '', null, {}, box);
  main.before(shell);
  main.hidden = true;
  let me = await api('GET', '/api/me');
  if (!me.ok || !roles.includes(me.data.role)) {
    await new Promise((done) => {
      const input = el('input', '', null, { type: 'password', id: 'code', autocomplete: 'current-password', required: true });
      const err = el('p', 'err', null, { hidden: true });
      const form = el('form', '', null, {}, el('label', '', 'رمز الدخول', { htmlFor: 'code' }), input, err, el('button', 'block big', 'دخول'));
      form.onsubmit = async (ev) => {
        ev.preventDefault();
        const r = await api('POST', '/api/login', { roles, code: input.value });
        if (r.ok) return done();
        err.textContent = errorText(r.data);
        err.hidden = false;
      };
      box.replaceChildren(form);
    });
    me = await api('GET', '/api/me');
  }
  if (needName && me.data.role !== 'admin' && !me.data.staffId) {
    const list = (await api('GET', '/api/staff-names')).data.staff ?? [];
    await new Promise((done) => {
      if (!list.length) return box.replaceChildren(el('p', 'note warn', 'لم تُضف الإدارة أسماء الموظفين بعد. أضفها من صفحة الإدارة ثم حدّث هذه الصفحة.'));
      const pick = el('select', '', null, { id: 'staff-name', required: true },
        el('option', '', 'اختر من القائمة', { value: '', disabled: true, selected: true }),
        ...[...list].sort((a, b) => a.name.localeCompare(b.name, 'ar')).map((s) => el('option', '', s.name, { value: s.id })));
      const go = el('button', 'block big', 'متابعة', { disabled: true });
      pick.onchange = () => { go.disabled = !pick.value; };
      const form = el('form', '', null, {}, el('label', '', 'اسمك', { htmlFor: 'staff-name' }), pick, go);
      form.onsubmit = async (ev) => {
        ev.preventDefault();
        if (!pick.value) return;
        go.disabled = true;
        if ((await api('POST', '/api/session/name', { staffId: Number(pick.value) })).ok) done(); else go.disabled = false;
      };
      box.replaceChildren(form);
    });
    me = await api('GET', '/api/me');
  }
  shell.remove();
  main.hidden = false;
  $('school').textContent = me.data.school;
  $('who').replaceChildren(me.data.name ? me.data.name : '', el('button', 'sec', 'خروج', {
    type: 'button',
    onclick: async () => { await api('POST', '/api/logout', {}); location.reload(); },
  }));
  return me.data;
}

/** عند انتهاء الجلسة أثناء التحديث */
export const expired = (r) => { if (r.status === 401) location.reload(); return r.status === 401; };

import { $, api, errorText } from './common.js';

if ((await api('GET', '/api/state')).data.setup) location.replace('/admin');

$('form').onsubmit = async (ev) => {
  ev.preventDefault();
  const v = (id) => $(id).value.trim();
  const r = await api('POST', '/api/setup', {
    setupCode: $('setupCode').value,
    school: v('school'), point: v('point'), closeAt: v('closeAt'), timezone: v('timezone'),
    codes: { teacher: v('teacher'), gate: v('gate'), admin: v('admin') },
  });
  if (!r.ok) { $('err').textContent = errorText(r.data); $('err').hidden = false; return; }
  await api('POST', '/api/login', { role: 'admin', code: v('admin') });
  location.replace('/admin');
};

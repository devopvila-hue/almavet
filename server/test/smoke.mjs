/* Prueba de humo del backend (sin Google): reserva, conflicto, login, panel.
   Uso: node server/test/smoke.mjs   (con el servidor arrancado en $BASE_URL) */
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const ADMIN = process.env.ADMIN_PASSWORD || '';
let failed = 0;

const check = (name, ok, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} ${name}${extra ? ' — ' + extra : ''}`);
  if (!ok) failed++;
};

async function j(path, options = {}) {
  const res = await fetch(BASE + path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  let body = null;
  try { body = await res.json(); } catch { /* noop */ }
  return { status: res.status, body, headers: res.headers };
}

const health = await j('/api/health');
check('GET /api/health', health.status === 200 && health.body?.ok === true, health.body?.storage);

const avail = await j('/api/availability');
check('GET /api/availability', avail.status === 200 && Array.isArray(avail.body?.busy));

// Primer hueco libre a 2 días vista
const d = new Date(Date.now() + 2 * 86400000);
const dateKey = d.toLocaleDateString('en-CA');
const hour = 15;
const payload = {
  ownerName: 'Smoke Test', phone: '0799000111', email: 'smoke@example.com',
  petName: 'Toby', petType: 'câine', reason: 'Vaccinare', notes: 'test automat',
  dateKey, hour,
};
const created = await j('/api/bookings', { method: 'POST', body: JSON.stringify(payload) });
check('POST /api/bookings', created.status === 201 || created.status === 409, `status ${created.status}`);

const dup = await j('/api/bookings', { method: 'POST', body: JSON.stringify(payload) });
check('El mismo hueco se rechaza (409)', dup.status === 409);

const invalid = await j('/api/bookings', { method: 'POST', body: JSON.stringify({ ...payload, hour: 3 }) });
check('Hueco fuera de horario rechazado (422)', invalid.status === 422);

if (ADMIN) {
  const login = await fetch(BASE + '/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: ADMIN }),
  });
  const cookie = login.headers.get('set-cookie')?.split(';')[0] || '';
  check('POST /api/admin/login', login.status === 200, `cookie ${cookie ? 'sí' : 'no'}`);
  const list = await j('/api/admin/bookings', { headers: { Cookie: cookie } });
  check('GET /api/admin/bookings (sesión)', list.status === 200 && Array.isArray(list.body?.bookings));
  const csv = await fetch(BASE + '/api/admin/export.csv', { headers: { Cookie: cookie } });
  check('GET /api/admin/export.csv', csv.status === 200);
  const g = await j('/api/admin/google/status', { headers: { Cookie: cookie } });
  check('GET /api/admin/google/status', g.status === 200, `conectado: ${g.body?.connected}`);
  if (created.body?.booking?.id) {
    const del = await j(`/api/admin/bookings/${created.body.booking.id}`, { method: 'DELETE', headers: { Cookie: cookie } });
    check('DELETE reserva de prueba', del.status === 200);
  }
}

console.log(failed ? `\n${failed} prueba(s) fallaron` : '\nTodo correcto');
process.exit(failed ? 1 : 0);

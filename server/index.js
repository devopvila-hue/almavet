/* ============================================================
   AlmaVet — Backend API
   · Reservas online (guardadas en la base de datos)
   · Disponibilidad sincronizada con Google Calendar
   · Conexión de la cuenta de Gmail (OAuth) desde el panel /admin
   · Panel de administración protegido con contraseña

   Arranque:  cd server && cp .env.example .env  → rellena .env → npm start
   ============================================================ */
require('dotenv').config({ path: require('node:path').join(__dirname, '.env') });

const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const cookieParser = require('cookie-parser');

const db = require('./lib/db');
const google = require('./lib/google');
const { CLINIC, isBookableSlot, slotsInRange, localParts, pad, isValidDateKey } = require('./lib/clinic');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const SITE_DIR = path.join(__dirname, '..', 'site');
const SESSION_COOKIE = 'almavet_sid';
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-secret-change-me';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

app.disable('x-powered-by');
// Detrás de un proxy HTTPS (Railway/Render/Caddy): confiar en X-Forwarded-*
app.set('trust proxy', 1);
app.use(express.json({ limit: '64kb' }));
app.use(cookieParser(SESSION_SECRET));

/* ---------------- CORS (solo si el front vive en otro dominio) --------------- */
app.use((req, res, next) => {
  const origin = process.env.CORS_ORIGIN;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
  }
  next();
});

/* ---------------- Sesión del admin (cookie firmada) --------------- */
function signSession(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}
function readSession(req) {
  const raw = req.cookies[SESSION_COOKIE];
  if (!raw) return null;
  const [data, sig] = raw.split('.');
  if (!data || !sig) return null;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const s = JSON.parse(Buffer.from(data, 'base64url').toString());
    if (s.exp && s.exp < Date.now()) return null;
    return s;
  } catch {
    return null;
  }
}
function requireAdmin(req, res, next) {
  const s = readSession(req);
  if (!s?.admin) return res.status(401).json({ error: 'No autenticado' });
  next();
}
function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

/* ---------------- Rate limit sencillo en memoria --------------- */
const hits = new Map();
function rateLimit(max, windowMs) {
  return (req, res, next) => {
    const key = `${req.ip}:${req.path}`;
    const now = Date.now();
    const rec = hits.get(key);
    if (!rec || now > rec.reset) {
      hits.set(key, { count: 1, reset: now + windowMs });
      return next();
    }
    rec.count++;
    if (rec.count > max) {
      return res.status(429).json({ error: 'Prea multe încercări. Încearcă din nou peste câteva minute.' });
    }
    next();
  };
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hits) if (now > v.reset) hits.delete(k);
}, 60000).unref();

/* ---------------- Validación de una reserva --------------- */
function sanitizeBooking(body) {
  const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
  const b = {
    ownerName: clean(body.ownerName, 80),
    phone: clean(body.phone, 40),
    email: clean(body.email, 120),
    petName: clean(body.petName, 60),
    petType: clean(body.petType, 40),
    reason: clean(body.reason, 80),
    notes: clean(body.notes, 800),
    dateKey: clean(body.dateKey, 10),
    hour: Number(body.hour),
  };
  const errors = [];
  if (b.ownerName.length < 2) errors.push('Numele este obligatoriu.');
  if (!/^[+()\d\s.-]{6,}$/.test(b.phone)) errors.push('Telefonul nu pare valid.');
  if (b.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(b.email)) errors.push('Emailul nu pare valid.');
  if (b.petName.length < 1) errors.push('Numele animalului este obligatoriu.');
  if (!b.petType) errors.push('Tipul animalului este obligatoriu.');
  if (!b.reason) errors.push('Motivul vizitei este obligatoriu.');
  if (!isBookableSlot(b.dateKey, b.hour)) errors.push('Slotul ales nu este disponibil.');
  return { booking: b, errors };
}

/* ---------------- Disponibilidad (web + Google) --------------- */
async function busyKeys(fromDateKey, days = 35) {
  const keys = new Set();
  // 1) reservas propias
  for (const b of db.list()) {
    if (b.status !== 'cancelled') keys.add(`${b.dateKey}_${b.hour}`);
  }
  // 2) Google Calendar
  if (google.status().connected) {
    try {
      const all = slotsInRange(fromDateKey, days);
      const first = all[0].split('_')[0];
      const last = all[all.length - 1].split('_')[0];
      const timeMin = new Date(`${first}T00:00:00Z`).toISOString();
      const timeMax = new Date(`${last}T23:59:59Z`).toISOString();
      const gbusy = await google.getBusySlots(timeMin, timeMax);
      gbusy.forEach((k) => keys.add(k));
    } catch (e) {
      console.warn('[availability] Google no disponible:', e.message);
    }
  }
  return keys;
}

/* ============================================================
   API PÚBLICA
   ============================================================ */

app.get('/api/health', (req, res) => {
  const g = google.status();
  res.json({
    ok: true,
    clinic: CLINIC.name,
    storage: db.driver,
    google: { configured: g.configured, connected: g.connected, account: g.account },
    baseUrl: google.publicBaseUrl(req),
    timezone: CLINIC.timezone,
    now: localParts(),
  });
});

/** Configuración pública para el front */
app.get('/api/config', (req, res) => {
  res.json({
    clinic: {
      name: CLINIC.name,
      phone: CLINIC.phone,
      address: CLINIC.address,
      timezone: CLINIC.timezone,
      openHour: CLINIC.openHour,
      closeHour: CLINIC.closeHour,
      closedDays: CLINIC.closedDays,
      maxWeeksAhead: CLINIC.maxWeeksAhead,
    },
    googleConnected: google.status().connected,
    today: localParts().dateKey,
    baseUrl: google.publicBaseUrl(req),
  });
});

/** Disponibilidad: { busy: ["2026-03-04_14", ...], googleConnected } */
app.get('/api/availability', async (req, res, next) => {
  try {
    const from = isValidDateKey(req.query.from) ? req.query.from : localParts().dateKey;
    const busy = await busyKeys(from, 42);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      from,
      busy: [...busy],
      googleConnected: google.status().connected,
      generatedAt: new Date().toISOString(),
    });
  } catch (e) { next(e); }
});

/** Crear una reserva (desde la web) */
app.post('/api/bookings', rateLimit(10, 10 * 60 * 1000), async (req, res, next) => {
  try {
    const { booking, errors } = sanitizeBooking(req.body || {});
    if (errors.length) return res.status(422).json({ error: errors[0], errors });

    if (db.slotTaken(booking.dateKey, booking.hour)) {
      return res.status(409).json({ error: 'Slotul tocmai a fost ocupat. Alege altă oră.' });
    }

    const record = db.insert({
      id: 'bk_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'),
      ...booking,
      status: 'confirmed',
      source: 'web',
      createdAt: new Date().toISOString(),
    });

    // Google Calendar: crear el evento
    let googleError = null;
    if (google.status().connected) {
      try {
        const evId = await google.createEvent(record);
        if (evId) {
          db.setEventId(record.id, evId);
          record.googleEventId = evId;
        }
      } catch (e) {
        googleError = e.message;
        console.warn('[bookings] evento de Google falló:', e.message);
      }

      // Aviso por email al cabinet (si está configurado)
      const to = (process.env.NOTIFY_EMAILS || process.env.CLINIC_EMAIL || '').trim();
      if (to) {
        try {
          await google.sendMail({
            to,
            subject: `🐾 Programare nouă — ${record.petName} (${record.dateKey} ${pad(record.hour)}:00)`,
            text: `Programare nouă pe site-ul AlmaVet\n\n` +
              `Data: ${record.dateKey} ${pad(record.hour)}:00\n` +
              `Stăpân: ${record.ownerName}\nTelefon: ${record.phone}\n` +
              (record.email ? `Email: ${record.email}\n` : '') +
              `Animal: ${record.petName} (${record.petType})\nMotiv: ${record.reason}\n` +
              (record.notes ? `Detalii: ${record.notes}\n` : '') +
              `Cod: ${record.id}\n`,
            html: `<h2>Programare nouă pe site</h2><ul>` +
              `<li><b>Data:</b> ${record.dateKey} ${pad(record.hour)}:00</li>` +
              `<li><b>Stăpân:</b> ${record.ownerName}</li>` +
              `<li><b>Telefon:</b> ${record.phone}</li>` +
              (record.email ? `<li><b>Email:</b> ${record.email}</li>` : '') +
              `<li><b>Animal:</b> ${record.petName} (${record.petType})</li>` +
              `<li><b>Motiv:</b> ${record.reason}</li>` +
              (record.notes ? `<li><b>Detalii:</b> ${record.notes}</li>` : '') +
              `<li><b>Cod:</b> ${record.id}</li></ul>`,
          });
        } catch (e) {
          console.warn('[bookings] email de aviso falló:', e.message);
        }
      }
    }

    res.status(201).json({
      booking: record,
      syncedToGoogle: !!record.googleEventId,
      googleError,
    });
  } catch (e) { next(e); }
});

/** Consultar una reserva por código (para el cliente) */
app.get('/api/bookings/:id', (req, res) => {
  const b = db.get(req.params.id);
  if (!b) return res.status(404).json({ error: 'Programarea nu a fost găsită.' });
  res.json({ booking: b });
});

/** Cancelar una reserva por código (cliente) */
app.post('/api/bookings/:id/cancel', rateLimit(10, 10 * 60 * 1000), async (req, res, next) => {
  try {
    const b = db.get(req.params.id);
    if (!b) return res.status(404).json({ error: 'Programarea nu a fost găsită.' });
    if (b.status === 'cancelled') return res.json({ booking: b });
    if (b.googleEventId && google.status().connected) {
      try { await google.deleteEvent(b.googleEventId); } catch (e) { console.warn(e.message); }
    }
    res.json({ booking: db.cancel(b.id) });
  } catch (e) { next(e); }
});

/* ============================================================
   ADMIN — login y gestión
   ============================================================ */

app.post('/api/admin/login', rateLimit(8, 10 * 60 * 1000), (req, res) => {
  if (!ADMIN_PASSWORD) {
    return res.status(500).json({ error: 'ADMIN_PASSWORD nu este setat în server/.env' });
  }
  const { password } = req.body || {};
  if (!password || !safeEqual(password, ADMIN_PASSWORD)) {
    return res.status(401).json({ error: 'Parolă greșită.' });
  }
  res.cookie(SESSION_COOKIE, signSession({ admin: true, exp: Date.now() + 12 * 3600 * 1000 }), {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
    maxAge: 12 * 3600 * 1000,
  });
  res.json({ ok: true });
});

app.post('/api/admin/logout', (req, res) => {
  res.clearCookie(SESSION_COOKIE);
  res.json({ ok: true });
});

app.get('/api/admin/me', (req, res) => {
  const s = readSession(req);
  res.json({ admin: !!s?.admin });
});

app.get('/api/admin/bookings', requireAdmin, async (req, res, next) => {
  try {
    const busy = await busyKeys(localParts().dateKey, 42);
    res.json({ bookings: db.list(), busy: [...busy], google: google.status() });
  } catch (e) { next(e); }
});

/** Crear reserva manualmente (desde el panel) */
app.post('/api/admin/bookings', requireAdmin, async (req, res, next) => {
  try {
    const { booking, errors } = sanitizeBooking(req.body || {});
    if (errors.length) return res.status(422).json({ error: errors[0], errors });
    if (db.slotTaken(booking.dateKey, booking.hour)) {
      return res.status(409).json({ error: 'Slotul este deja ocupat.' });
    }
    const record = db.insert({
      id: 'bk_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'),
      ...booking, status: 'confirmed', source: 'admin', createdAt: new Date().toISOString(),
    });
    if (google.status().connected) {
      try {
        const evId = await google.createEvent(record);
        if (evId) { db.setEventId(record.id, evId); record.googleEventId = evId; }
      } catch (e) { console.warn(e.message); }
    }
    res.status(201).json({ booking: record });
  } catch (e) { next(e); }
});

app.patch('/api/admin/bookings/:id', requireAdmin, async (req, res, next) => {
  try {
    const b = db.get(req.params.id);
    if (!b) return res.status(404).json({ error: 'Programarea nu a fost găsită.' });
    const merged = { ...b, ...req.body };
    const { booking, errors } = sanitizeBooking(merged);
    if (errors.length) return res.status(422).json({ error: errors[0], errors });
    if ((booking.dateKey !== b.dateKey || booking.hour !== b.hour) && db.slotTaken(booking.dateKey, booking.hour)) {
      return res.status(409).json({ error: 'Slotul este deja ocupat.' });
    }
    const updated = db.update(b.id, { ...booking, status: merged.status || b.status });
    if (google.status().connected && b.googleEventId) {
      try { await google.updateEvent(b.googleEventId, updated); } catch (e) { console.warn(e.message); }
    }
    res.json({ booking: updated });
  } catch (e) { next(e); }
});

app.delete('/api/admin/bookings/:id', requireAdmin, async (req, res, next) => {
  try {
    const b = db.get(req.params.id);
    if (!b) return res.status(404).json({ error: 'Programarea nu a fost găsită.' });
    if (b.googleEventId && google.status().connected) {
      try { await google.deleteEvent(b.googleEventId); } catch (e) { console.warn(e.message); }
    }
    db.remove(b.id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/** Exportar todas las reservas a CSV */
app.get('/api/admin/export.csv', requireAdmin, (req, res) => {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['Cod', 'Data', 'Ora start', 'Ora sfârșit', 'Stăpân', 'Telefon', 'Email',
    'Animal', 'Tip', 'Motiv', 'Detalii', 'Status', 'Sursă', 'Creat la'];
  const rows = db.list().map((b) => [
    b.id, b.dateKey, `${pad(b.hour)}:00`, `${pad(b.hour + 1)}:00`, b.ownerName, b.phone, b.email,
    b.petName, b.petType, b.reason, b.notes, b.status, b.source, b.createdAt,
  ].map(esc).join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="almavet-programari-${localParts().dateKey}.csv"`);
  res.send('\uFEFF' + [head.join(','), ...rows].join('\r\n'));
});

/* ---------------- Google: conexión de la cuenta de Gmail --------------- */

app.get('/api/admin/google/status', requireAdmin, async (req, res) => {
  const s = google.status();
  let calendars = [];
  if (s.connected) {
    try { calendars = await google.listCalendars(); } catch { /* sin permiso o token caducado */ }
  }
  res.json({ ...s, calendars });
});

app.get('/api/admin/google/connect', requireAdmin, (req, res) => {
  if (!google.isConfigured()) {
    return res.status(400).json({
      error: 'Faltan GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET en server/.env (ver README).',
    });
  }
  const { url, state } = google.buildAuthUrl(req);
  res.cookie('almavet_oauth_state', state, {
    httpOnly: true, sameSite: 'lax', maxAge: 10 * 60 * 1000,
    secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
  });
  res.json({ url });
});

app.get('/auth/google/callback', async (req, res) => {
  const { code, state, error } = req.query;
  const expected = req.cookies.almavet_oauth_state;
  const done = (ok, msg) =>
    res.redirect(`${google.publicBaseUrl(req)}/admin.html?google=${ok ? 'ok' : 'error'}${msg ? `&msg=${encodeURIComponent(msg)}` : ''}`);
  if (error) return done(false, String(error));
  if (!code) return done(false, 'Cod lipsă');
  if (!state || !expected || state !== expected) return done(false, 'State invalid (reîncearcă)');
  try {
    await google.exchangeCode(String(code), req);
    res.clearCookie('almavet_oauth_state');
    done(true);
  } catch (e) {
    console.error('[oauth]', e.message);
    done(false, e.message);
  }
});

app.post('/api/admin/google/disconnect', requireAdmin, async (req, res) => {
  const tokens = google.getTokens();
  google.clearTokens();
  // Revocar el permiso en Google (buena práctica)
  if (tokens?.refresh_token) {
    try {
      await fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: tokens.refresh_token }),
      });
    } catch { /* noop */ }
  }
  res.json({ ok: true });
});

/** Enviar todas las reservas futuras al calendario de Google (re-sincronizar) */
app.post('/api/admin/google/resync', requireAdmin, async (req, res, next) => {
  try {
    if (!google.status().connected) return res.status(400).json({ error: 'Google no está conectado' });
    const today = localParts().dateKey;
    let created = 0, updated = 0, failed = 0;
    for (const b of db.list()) {
      if (b.status === 'cancelled' || b.dateKey < today) continue;
      try {
        if (b.googleEventId) {
          await google.updateEvent(b.googleEventId, b);
          updated++;
        } else {
          const evId = await google.createEvent(b);
          if (evId) { db.setEventId(b.id, evId); created++; }
        }
      } catch (e) {
        failed++;
        console.warn('[resync]', b.id, e.message);
      }
    }
    res.json({ created, updated, failed });
  } catch (e) { next(e); }
});

/* ---------------- Front-end estático --------------- */
app.use(express.static(SITE_DIR, {
  extensions: ['html'],
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
  },
}));
app.get('/admin', (req, res) => res.sendFile(path.join(SITE_DIR, 'admin.html')));
app.use((req, res) => res.status(404).sendFile(path.join(SITE_DIR, 'index.html')));

/* ---------------- Errores --------------- */
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error('[error]', err);
  res.status(err.status || 500).json({ error: 'Eroare internă. Încearcă din nou.' });
});

app.listen(PORT, () => {
  const g = google.status();
  console.log(`\n  🐾 AlmaVet backend pornit`);
  console.log(`     Sit + API:  http://localhost:${PORT}`);
  console.log(`     Admin:      http://localhost:${PORT}/admin.html`);
  console.log(`     Storage:    ${db.driver}`);
  console.log(`     Google:     ${g.configured ? (g.connected ? `conectat (${g.account || '?'})` : 'configurat, neconectat') : 'NECONFIGURAT — vezi server/.env'}`);
  if (process.env.PUBLIC_BASE_URL) console.log(`     URL public: ${process.env.PUBLIC_BASE_URL}`);
  console.log('');
});

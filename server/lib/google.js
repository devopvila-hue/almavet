/* ============================================================
   Google — OAuth 2.0 (sin dependencias) + Google Calendar API
   Permite conectar la cuenta de Gmail del cabinet y sincronizar
   las reservas de la web con su Google Calendar.
   ============================================================ */
const crypto = require('node:crypto');
const db = require('./db');

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';
const CAL_API = 'https://www.googleapis.com/calendar/v3';

// calendar.events  → crear/editar/borrar eventos
// calendar.readonly → leer la disponibilidad (free/busy)
// openid email profile → saber qué cuenta de Gmail se ha conectado
// gmail.send → avisos por email al cabinet (opcional, se puede quitar)
const SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/gmail.send',
];

const TOKEN_KEY = 'google_tokens';

// En producción (HTTPS) el redirect tiene prioridad; si no se define, se deduce del host.
function publicBaseUrl(req) {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL.replace(/\/$/, '');
  const proto = req.headers['x-forwarded-proto'] || req.protocol;
  return `${proto}://${req.get('host')}`;
}

function isConfigured() {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

function redirectUri(req) {
  if (process.env.GOOGLE_REDIRECT_URI) return process.env.GOOGLE_REDIRECT_URI;
  return `${publicBaseUrl(req)}/auth/google/callback`;
}

/* ---------- Tokens (en la base de datos) ---------- */
function getTokens() {
  return db.getSetting(TOKEN_KEY) || null;
}

function saveTokens(tokens) {
  const prev = getTokens() || {};
  const merged = {
    ...prev,
    ...tokens,
    // el refresh_token solo llega la primera vez: no perderlo
    refresh_token: tokens.refresh_token || prev.refresh_token,
    expires_at: tokens.expires_in ? Date.now() + (tokens.expires_in - 60) * 1000 : prev.expires_at,
  };
  db.setSetting(TOKEN_KEY, merged);
  return merged;
}

function clearTokens() {
  db.delSetting(TOKEN_KEY);
}

/* ---------- OAuth ---------- */
function buildAuthUrl(req) {
  const state = crypto.randomBytes(24).toString('hex');
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(req),
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    include_granted_scopes: 'true',
    prompt: 'consent',
    state,
  });
  return { url: `${AUTH_URL}?${params.toString()}`, state };
}

async function exchangeCode(code, req) {
  const body = new URLSearchParams({
    code,
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    redirect_uri: redirectUri(req),
    grant_type: 'authorization_code',
  });
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error_description || json.error || 'Token exchange failed');
  const tokens = saveTokens(json);
  // Guardar qué cuenta es
  try {
    const me = await fetch(USERINFO_URL, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    }).then((r) => r.json());
    saveTokens({ account: me.email || null, account_name: me.name || null });
  } catch { /* no crítico */ }
  return getTokens();
}

async function getAccessToken() {
  const tokens = getTokens();
  if (!tokens || (!tokens.access_token && !tokens.refresh_token)) return null;
  if (tokens.access_token && tokens.expires_at && Date.now() < tokens.expires_at) {
    return tokens.access_token;
  }
  if (!tokens.refresh_token) return tokens.access_token || null;

  const body = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    refresh_token: tokens.refresh_token,
    grant_type: 'refresh_token',
  });
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const json = await res.json();
  if (!res.ok) {
    console.error('[google] refresh falló:', json.error_description || json.error);
    return null;
  }
  const fresh = saveTokens(json);
  return fresh.access_token;
}

function status() {
  const t = getTokens();
  return {
    configured: isConfigured(),
    connected: !!(t && (t.refresh_token || t.access_token)),
    account: t?.account || null,
    accountName: t?.account_name || null,
    calendarId: process.env.GOOGLE_CALENDAR_ID || 'primary',
    timezone: process.env.CLINIC_TIMEZONE || 'Europe/Bucharest',
  };
}

/* ---------- Calendar API ---------- */
async function calFetch(pathname, options = {}) {
  const token = await getAccessToken();
  if (!token) throw new Error('Google no está conectado');
  const res = await fetch(`${CAL_API}${pathname}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  if (res.status === 204) return null;
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* noop */ }
  if (!res.ok) {
    const msg = json?.error?.message || text || res.statusText;
    const err = new Error(`Calendar API ${res.status}: ${msg}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

function calendarId() {
  return encodeURIComponent(process.env.GOOGLE_CALENDAR_ID || 'primary');
}

function slotRange(dateKey, hour) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, d, hour, 0, 0));
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

function bookingToEvent(b) {
  const tz = process.env.CLINIC_TIMEZONE || 'Europe/Bucharest';
  const { start, end } = slotRange(b.dateKey, b.hour);
  const lines = [
    `👤 Stăpân: ${b.ownerName}`,
    `📞 Telefon: ${b.phone}`,
    b.email ? `✉️ Email: ${b.email}` : null,
    `🐾 Animal: ${b.petName} (${b.petType})`,
    `🩺 Motiv: ${b.reason}`,
    b.notes ? `📝 Detalii: ${b.notes}` : null,
    `🔖 Cod: ${b.id}`,
    '',
    'Programare creată automat de pe site-ul AlmaVet.',
  ].filter(Boolean);
  return {
    summary: `🐾 ${b.petName} — ${b.reason} (${b.ownerName})`,
    description: lines.join('\n'),
    location: 'Bloc F1, Bd. Matei Basarab 58, Slobozia 920072, Ialomița',
    start: { dateTime: start, timeZone: tz },
    end: { dateTime: end, timeZone: tz },
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'popup', minutes: 60 },
        { method: 'email', minutes: 24 * 60 },
      ],
    },
  };
}

async function createEvent(booking) {
  const ev = await calFetch(`/calendars/${calendarId()}/events`, {
    method: 'POST',
    body: JSON.stringify(bookingToEvent(booking)),
  });
  return ev?.id || null;
}

async function updateEvent(eventId, booking) {
  const ev = await calFetch(`/calendars/${calendarId()}/events/${encodeURIComponent(eventId)}`, {
    method: 'PATCH',
    body: JSON.stringify(bookingToEvent(booking)),
  });
  return ev?.id || eventId;
}

async function deleteEvent(eventId) {
  try {
    await calFetch(`/calendars/${calendarId()}/events/${encodeURIComponent(eventId)}`, {
      method: 'DELETE',
    });
  } catch (e) {
    if (e.status !== 404 && e.status !== 410) throw e;
  }
}

/**
 * Devuelve un Set con claves "YYYY-MM-DD_H" de los huecos ya ocupados en
 * Google Calendar (eventos propios y de otras personas con "busy").
 */
async function getBusySlots(timeMinISO, timeMaxISO) {
  const body = {
    timeMin: timeMinISO,
    timeMax: timeMaxISO,
    timeZone: process.env.CLINIC_TIMEZONE || 'Europe/Bucharest',
    items: [{ id: process.env.GOOGLE_CALENDAR_ID || 'primary' }],
  };
  const json = await calFetch('/freeBusy', { method: 'POST', body: JSON.stringify(body) });
  const cal = json?.calendars?.[process.env.GOOGLE_CALENDAR_ID || 'primary'];
  const busy = new Set();
  const tz = process.env.CLINIC_TIMEZONE || 'Europe/Bucharest';
  for (const b of cal?.busy || []) {
    // Marca cada hora completa que toca el intervalo ocupado
    const start = new Date(b.start);
    const end = new Date(b.end);
    for (let t = new Date(start); t < end; t = new Date(t.getTime() + 30 * 60 * 1000)) {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false,
      }).formatToParts(t);
      const get = (type) => parts.find((p) => p.type === type)?.value;
      const hour = Number(get('hour')) % 24;
      busy.add(`${get('year')}-${get('month')}-${get('day')}_${hour}`);
    }
  }
  return busy;
}

/** Crea el evento "cierre" de vacaciones / días bloqueados (opcional). */
async function listCalendars() {
  const json = await calFetch('/users/me/calendarList?maxResults=100');
  return (json?.items || []).map((c) => ({ id: c.id, summary: c.summary, primary: !!c.primary }));
}

/* ---------- Gmail: aviso al cabinet (opcional) ---------- */
function b64url(str) {
  return Buffer.from(str, 'utf8').toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sendMail({ to, subject, text, html }) {
  const token = await getAccessToken();
  if (!token) throw new Error('Google no está conectado');
  const boundary = 'almavet_' + crypto.randomBytes(8).toString('hex');
  const from = getTokens()?.account || 'me';
  const raw = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: =?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    b64url(text).replace(/(.{76})/g, '$1\n'),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    b64url(html || text).replace(/(.{76})/g, '$1\n'),
    `--${boundary}--`,
    '',
  ].join('\r\n');

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: b64url(raw) }),
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Gmail API ${res.status}: ${t}`);
  }
  return true;
}

module.exports = {
  SCOPES,
  isConfigured,
  buildAuthUrl,
  publicBaseUrl,
  exchangeCode,
  getAccessToken,
  status,
  getTokens,
  clearTokens,
  createEvent,
  updateEvent,
  deleteEvent,
  getBusySlots,
  listCalendars,
  sendMail,
  bookingToEvent,
};

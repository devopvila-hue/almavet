/* ============================================================
   AlmaVet — Configuración del cabinet y utilidades de fechas
   ============================================================ */
const CLINIC = {
  name: process.env.CLINIC_NAME || 'AlmaVet',
  phone: process.env.CLINIC_PHONE || '+40799587066',
  email: process.env.CLINIC_EMAIL || '',
  address: 'Bloc F1, Bd. Matei Basarab 58, Slobozia 920072, Ialomița',
  timezone: process.env.CLINIC_TIMEZONE || 'Europe/Bucharest',
  openHour: 12,
  closeHour: 20,
  closedDays: [0], // domingo
  slotMinutes: 60,
  maxWeeksAhead: 4,
};

const pad = (n) => String(n).padStart(2, '0');

/** Hora local (zona del cabinet) de un instante → { dateKey, hour } */
function localParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: CLINIC.timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return {
    dateKey: `${get('year')}-${get('month')}-${get('day')}`,
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
  };
}

/** ISO 8601 con desfase de la zona del cabinet, p.ej. 2026-03-04T14:00:00+02:00 */
function toClinicISO(dateKey, hour) {
  const [y, m, d] = dateKey.split('-').map(Number);
  // Averigua el desfase real de la zona para esa fecha
  const probe = new Date(Date.UTC(y, m - 1, d, hour, 0, 0));
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: CLINIC.timezone, timeZoneName: 'longOffset',
  });
  const tzPart = fmt.formatToParts(probe).find((p) => p.type === 'timeZoneName')?.value || 'GMT+00:00';
  const offset = tzPart.replace('GMT', '') || '+00:00';
  return `${dateKey}T${pad(hour)}:00:00${offset === '' ? '+00:00' : offset}`;
}

function isValidDateKey(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/** ¿El hueco es un hueco válido del cabinet y está en el futuro? */
function isBookableSlot(dateKey, hour) {
  if (!isValidDateKey(dateKey)) return false;
  if (!Number.isInteger(hour) || hour < CLINIC.openHour || hour >= CLINIC.closeHour) return false;
  const [y, m, d] = dateKey.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (CLINIC.closedDays.includes(dow)) return false;

  const now = localParts();
  if (dateKey < now.dateKey) return false;
  if (dateKey === now.dateKey && hour <= now.hour) return false;

  // No más de X semanas vista
  const limit = new Date(Date.UTC(y, m - 1, d));
  const today = new Date(`${now.dateKey}T00:00:00Z`);
  const days = (limit - today) / 86400000;
  if (days > CLINIC.maxWeeksAhead * 7 + 7) return false;
  return true;
}

/** Lista de claves de hueco (dateKey_hour) de un rango de días */
function slotsInRange(fromDateKey, days = 35) {
  const out = [];
  const [y, m, d] = fromDateKey.split('-').map(Number);
  for (let i = 0; i < days; i++) {
    const day = new Date(Date.UTC(y, m - 1, d + i));
    const key = day.toISOString().slice(0, 10);
    for (let h = CLINIC.openHour; h < CLINIC.closeHour; h++) {
      out.push(`${key}_${h}`);
    }
  }
  return out;
}

module.exports = { CLINIC, pad, localParts, toClinicISO, isValidDateKey, isBookableSlot, slotsInRange };

/* ============================================================
   Almacenamiento — SQLite nativo de Node (node:sqlite, Node >= 22.5)
   Sin dependencias nativas. Si el Node es más antiguo, se usa un
   almacén JSON en disco con la misma interfaz (fallback).
   ============================================================ */
const fs = require('node:fs');
const path = require('node:path');

// Carpeta de datos: DATA_DIR (volumen montado en producción) o server/data
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

let impl;

function trySqlite() {
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(DATA_DIR, 'almavet.db'));
    db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS bookings (
        id          TEXT PRIMARY KEY,
        date_key    TEXT NOT NULL,
        hour        INTEGER NOT NULL,
        owner_name  TEXT NOT NULL,
        phone       TEXT NOT NULL,
        email       TEXT,
        pet_name    TEXT NOT NULL,
        pet_type    TEXT NOT NULL,
        reason      TEXT NOT NULL,
        notes       TEXT,
        status      TEXT NOT NULL DEFAULT 'confirmed',
        source      TEXT NOT NULL DEFAULT 'web',
        google_event_id TEXT,
        created_at  TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS ux_slot
        ON bookings (date_key, hour) WHERE status != 'cancelled';
      CREATE INDEX IF NOT EXISTS ix_date ON bookings (date_key);
      CREATE TABLE IF NOT EXISTS settings (
        key   TEXT PRIMARY KEY,
        value TEXT
      );
    `);
    console.log('[db] SQLite:', path.join(DATA_DIR, 'almavet.db'));
    return sqliteImpl(db);
  } catch (e) {
    console.warn('[db] node:sqlite no disponible (' + e.message + '), usando JSON en disco');
    return jsonImpl();
  }
}

function sqliteImpl(db) {
  const stmt = {
    insert: db.prepare(`INSERT INTO bookings
      (id,date_key,hour,owner_name,phone,email,pet_name,pet_type,reason,notes,status,source,google_event_id,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`),
    all: db.prepare(`SELECT * FROM bookings ORDER BY date_key, hour`),
    byId: db.prepare(`SELECT * FROM bookings WHERE id = ?`),
    bySlot: db.prepare(`SELECT * FROM bookings WHERE date_key = ? AND hour = ? AND status != 'cancelled'`),
    del: db.prepare(`DELETE FROM bookings WHERE id = ?`),
    cancel: db.prepare(`UPDATE bookings SET status = 'cancelled' WHERE id = ?`),
    upd: db.prepare(`UPDATE bookings SET owner_name=?, phone=?, email=?, pet_name=?, pet_type=?, reason=?, notes=?, status=? WHERE id = ?`),
    setEvent: db.prepare(`UPDATE bookings SET google_event_id = ? WHERE id = ?`),
    getSetting: db.prepare(`SELECT value FROM settings WHERE key = ?`),
    setSetting: db.prepare(`INSERT INTO settings (key,value) VALUES (?,?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`),
    delSetting: db.prepare(`DELETE FROM settings WHERE key = ?`),
  };

  const row = (r) => r && {
    id: r.id,
    dateKey: r.date_key,
    hour: Number(r.hour),
    ownerName: r.owner_name,
    phone: r.phone,
    email: r.email || '',
    petName: r.pet_name,
    petType: r.pet_type,
    reason: r.reason,
    notes: r.notes || '',
    status: r.status,
    source: r.source,
    googleEventId: r.google_event_id || null,
    createdAt: r.created_at,
  };

  return {
    driver: 'sqlite',
    list() { return stmt.all.all().map(row); },
    get(id) { return row(stmt.byId.get(id)); },
    slotTaken(dateKey, hour) { return !!stmt.bySlot.get(dateKey, hour); },
    insert(b) {
      stmt.insert.run(b.id, b.dateKey, b.hour, b.ownerName, b.phone, b.email || null,
        b.petName, b.petType, b.reason, b.notes || null, b.status || 'confirmed',
        b.source || 'web', b.googleEventId || null, b.createdAt);
      return this.get(b.id);
    },
    update(id, b) {
      stmt.upd.run(b.ownerName, b.phone, b.email || null, b.petName, b.petType,
        b.reason, b.notes || null, b.status || 'confirmed', id);
      return this.get(id);
    },
    remove(id) { stmt.del.run(id); },
    cancel(id) { stmt.cancel.run(id); return this.get(id); },
    setEventId(id, evId) { stmt.setEvent(id, evId || null); },
    getSetting(key) {
      const r = stmt.getSetting.get(key);
      if (!r) return null;
      try { return JSON.parse(r.value); } catch { return r.value; }
    },
    setSetting(key, value) {
      stmt.setSetting.run(key, JSON.stringify(value));
    },
    delSetting(key) { stmt.delSetting.run(key); },
  };
}

function jsonImpl() {
  const file = path.join(DATA_DIR, 'almavet.json');
  let store = { bookings: [], settings: {} };
  try { store = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* nuevo */ }
  const flush = () => fs.writeFileSync(file, JSON.stringify(store, null, 2));
  console.log('[db] JSON:', file);

  return {
    driver: 'json',
    list() {
      return [...store.bookings].sort((a, b) =>
        a.dateKey === b.dateKey ? a.hour - b.hour : a.dateKey.localeCompare(b.dateKey));
    },
    get(id) { return store.bookings.find((b) => b.id === id) || null; },
    slotTaken(dateKey, hour) {
      return store.bookings.some((b) => b.dateKey === dateKey && b.hour === hour && b.status !== 'cancelled');
    },
    insert(b) {
      store.bookings.push({ status: 'confirmed', source: 'web', ...b });
      flush();
      return this.get(b.id);
    },
    update(id, b) {
      const i = store.bookings.findIndex((x) => x.id === id);
      if (i < 0) return null;
      store.bookings[i] = { ...store.bookings[i], ...b, id };
      flush();
      return store.bookings[i];
    },
    remove(id) {
      store.bookings = store.bookings.filter((b) => b.id !== id);
      flush();
    },
    cancel(id) {
      const b = this.get(id);
      if (!b) return null;
      b.status = 'cancelled';
      flush();
      return b;
    },
    setEventId(id, evId) {
      const b = this.get(id);
      if (b) { b.googleEventId = evId || null; flush(); }
    },
    getSetting(key) { return store.settings[key] ?? null; },
    setSetting(key, value) { store.settings[key] = value; flush(); },
    delSetting(key) { delete store.settings[key]; flush(); },
  };
}

impl = trySqlite();

module.exports = impl;

# AlmaVet — Cabinet Veterinar Slobozia

Sitio web en **rumano nativo** para la clínica veterinaria AlmaVet, en Slobozia (Ialomița, Rumanía),
con **backend propio**: reservas online reales, panel de administración y **sincronización con
Google Calendar** usando la cuenta de Gmail del cabinet.

> La descripción original del sitio estático está en [`README-site.md`](README-site.md).
>
> **Publicar online con HTTPS:** guía paso a paso en [`DEPLOY.md`](DEPLOY.md)
> (Railway, Render o VPS con Docker + Caddy), incluido el volumen para la base de datos
> y las variables que hay que configurar.

---

## Estructura

```
almavet/
├── site/                     ← el sitio (front-end)
│   ├── index.html            página principal, 9 secciones en rumano
│   ├── admin.html            panel de administración (login + reservas + Google)
│   ├── styles.css            sistema de diseño + responsive
│   ├── script.js             calendario, reservas (API), estado abierto/cerrado
│   └── assets/               logo, favicon y fotos
├── server/                   ← backend (Node.js + Express)
│   ├── index.js              API REST + panel + OAuth de Google
│   ├── lib/google.js         OAuth 2.0 y Google Calendar API (sin dependencias)
│   ├── lib/db.js             SQLite (node:sqlite) con fallback JSON
│   ├── lib/clinic.js         horario, huecos de 1 hora, zona horaria
│   ├── .env.example          plantilla de configuración (copiar a .env)
│   └── data/                 base de datos local (ignorada por git)
├── package.json
└── .gitignore
```

---

## Arranque rápido (local)

```bash
# 1) dependencias del backend
npm --prefix server install

# 2) configuración
cp server/.env.example server/.env
#    → edita server/.env (al menos ADMIN_PASSWORD y SESSION_SECRET)

# 3) arrancar
npm start            # http://localhost:3000
#    sitio:  http://localhost:3000/
#    panel:  http://localhost:3000/admin.html
```

Requisitos: **Node.js 18+** (recomendado 22.5+, donde `node:sqlite` está disponible; si no,
la base de datos se guarda en `server/data/almavet.json` automáticamente).

---

## Conectar la cuenta de Gmail (Google Calendar)

La cuenta **no** se escribe en ningún archivo: se autoriza con OAuth desde el panel.

1. Entra en [Google Cloud Console](https://console.cloud.google.com/) y crea un proyecto.
2. **APIs y servicios → Biblioteca** → activa **Google Calendar API**.
   (Opcional, para los avisos por email: activa también **Gmail API**.)
3. **Pantalla de consentimiento OAuth** → tipo **Externo** → añade la dirección Gmail del
   cabinet como *usuario de prueba* (o publica la app si quieres que el permiso dure).
4. **Credenciales → Crear credenciales → ID de cliente de OAuth** → tipo **Aplicación web**.
   - URI de redirección autorizado:
     `http://localhost:3000/auth/google/callback`
     (en producción: `https://TU-DOMINIO/auth/google/callback`)
5. Copia **Client ID** y **Client Secret** en `server/.env`:

   ```env
   GOOGLE_CLIENT_ID=xxxxx.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=xxxxx
   GOOGLE_REDIRECT_URI=http://localhost:3000/auth/google/callback
   GOOGLE_CALENDAR_ID=primary          # o el ID de un calendario "AlmaVet — Programări"
   ```

6. Reinicia el servidor y abre **`/admin.html`** → tarjeta **Sincronizare Google Calendar**
   → botón **«🔗 Conectează Gmail / Google Calendar»** → elige la cuenta y acepta.

Desde ese momento:

- Cada reserva de la web **crea un evento** de 1 hora en el calendario, con nombre del dueño,
  teléfono, email, animal, motivo y código.
- Las **horas ocupadas** en el calendario (incluidos eventos personales) **dejan de estar
  disponibles** en la web (free/busy).
- Cancelar o borrar una reserva en el panel **borra el evento** del calendario.
- «↻ Retrimite programările în calendar» re-sincroniza las reservas futuras.
- Si `NOTIFY_EMAILS` o `CLINIC_EMAIL` están definidos, se envía un **aviso por email** al
  cabinet por cada reserva nueva (usa la Gmail conectada, permiso `gmail.send`).

---

## API

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/api/health` | estado del servidor, base de datos y Google |
| GET | `/api/config` | datos públicos del cabinet (horario, teléfono…) |
| GET | `/api/availability?from=YYYY-MM-DD` | huecos ocupados (`["2026-03-04_14", …]`) |
| POST | `/api/bookings` | crear reserva (valida hueco, guarda, sincroniza Google) |
| GET | `/api/bookings/:id` | consultar una reserva por código |
| POST | `/api/bookings/:id/cancel` | cancelar por código |
| POST | `/api/admin/login` | login del panel (cookie firmada, 12 h) |
| GET | `/api/admin/bookings` | listar todas (requiere sesión) |
| POST | `/api/admin/bookings` | crear reserva manualmente |
| PATCH | `/api/admin/bookings/:id` | editar / cambiar estado |
| DELETE | `/api/admin/bookings/:id` | borrar (y borrar el evento de Google) |
| GET | `/api/admin/export.csv` | exportar a CSV |
| GET | `/api/admin/google/status` | estado de la conexión + calendarios |
| GET | `/api/admin/google/connect` | URL de autorización de Google |
| GET | `/auth/google/callback` | retorno de Google (OAuth) |
| POST | `/api/admin/google/disconnect` | desconectar y revocar el permiso |
| POST | `/api/admin/google/resync` | reenviar reservas futuras al calendario |

---

## Seguridad

- `ADMIN_PASSWORD` y `SESSION_SECRET` son obligatorios en `server/.env`; nunca se suben al repo.
- Los tokens de Google se guardan solo en la base de datos local del servidor
  (permisos `calendar.events`, `calendar.readonly`, `gmail.send`); se pueden revocar desde
  el panel o desde la cuenta de Google.
- Límite de peticiones en reservas y login, validación y saneado de todos los campos.
- En producción sirve el backend detrás de **HTTPS** (reverse proxy) y usa un
  `SESSION_SECRET` largo y aleatorio. La cookie de sesión pasa a `Secure` automáticamente
  cuando el sitio está en HTTPS.

---

## Despliegue

El backend sirve también el sitio estático, así que **un solo proceso** basta:

- **VPS / Docker / Railway / Render / Fly.io**: `npm --prefix server install` y
  `npm start`, con las variables de `.env` en el panel del proveedor.
- Recuerda añadir `https://TU-DOMINIO/auth/google/callback` como URI de redirección en
  Google Cloud y actualizar `GOOGLE_REDIRECT_URI`.
- Si el sitio se publica aparte (por ejemplo, en un hosting estático), define en
  `index.html` / `admin.html`, antes de los scripts:
  `<script>window.ALMAVET_API_BASE = 'https://api.tu-dominio.ro/api';</script>`
  y `CORS_ORIGIN=https://tu-dominio.ro` en `server/.env`.

---

## Datos de la clínica

| Campo | Valor |
|---|---|
| Nombre | AlmaVet — Cabinet Veterinar |
| Doctora | Dr. Ivan Alexandra |
| Teléfono / WhatsApp | 0799 587 066 (+40 799 587 066) |
| Dirección | Bloc F1, Bd. Matei Basarab 58, Slobozia 920072, Ialomița |
| Horario | Luni–Sâmbătă 12:00–20:00 · Duminică închis |
| Eslogan | „Să fim buni. Atât. 💛" |
| Facebook | 4452 urmăritori · 4.2★ (104 recenzii Google) |
| Partner | Royal Canin |

**Servicios (12):** Consultații · Tratamente · Vaccinări · Microcipări · Deparazitări ·
Eliberări pașapoarte · Analize hematologice · Analize biochimice · Examene paraclinice ·
Chirurgie · Ecografie · Salon Cosmetică Felină și Canină

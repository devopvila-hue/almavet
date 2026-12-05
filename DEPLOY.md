# Despliegue online con HTTPS — AlmaVet

El backend sirve también la web, así que **un solo proceso** publica todo:
`/` (sitio), `/admin.html` (panel) y `/api/*` (API).

Elige una opción. Las dos primeras dan HTTPS automático con certificado
de Let's Encrypt y un dominio tipo `almavet.up.railway.app` sin comprar nada.

---

## Opción A — Railway (recomendada, 5 minutos)

1. Entra en <https://railway.com/> → **New Project → Deploy from GitHub repo**
   → elige `devopvila-hue/almavet`.
   Railway detecta el `Dockerfile` y `railway.json` y construye la imagen.
2. **Settings → Networking → Generate Domain** → obtienes
   `https://almavet-production-xxxx.up.railway.app` (HTTPS ya activo).
3. **Variables** (Settings → Variables), copiando de `server/.env.example`:

   | Variable | Valor |
   |---|---|
   | `PUBLIC_BASE_URL` | `https://almavet-production-xxxx.up.railway.app` |
   | `ADMIN_PASSWORD` | una contraseña fuerte |
   | `SESSION_SECRET` | una cadena larga aleatoria |
   | `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | de Google Cloud |
   | `GOOGLE_REDIRECT_URI` | `https://<tu-dominio>/auth/google/callback` |
   | `GOOGLE_CALENDAR_ID` | `primary` o el calendario «AlmaVet — Programări» |
   | `CLINIC_TIMEZONE` | `Europe/Bucharest` |
   | `CLINIC_EMAIL`, `NOTIFY_EMAILS` | emails del cabinet (opcional) |

4. **Volumen para la base de datos** (para no perder reservas al redesplegar):
   *New → Volume*, móntalo en `/data` y añade la variable `DATA_DIR=/data`.
5. En **Google Cloud → Credenciales → tu cliente OAuth**, añade como
   *URI de redirección autorizado*: `https://<tu-dominio>/auth/google/callback`.
6. Abre `https://<tu-dominio>/admin.html` → «Conectează Gmail / Google Calendar».

**Dominio propio** (ej. `almavet.ro`): *Settings → Networking → Custom Domain*,
crea el registro CNAME que indica Railway y cambia `PUBLIC_BASE_URL` y
`GOOGLE_REDIRECT_URI` al dominio nuevo.

---

## Opción B — Render

Ya está el `render.yaml` en el repo: **New → Blueprint → repo** y rellena las
variables marcadas como secretas. El plan gratuito duerme el servicio tras unos
minutos de inactividad; el disco persistente (para las reservas) requiere plan de pago.

---

## Opción C — Servidor propio (VPS) con Docker + Caddy

```bash
# en el servidor, con Docker y el repo clonado
cd almavet
cp server/.env.example .env      # rellena PUBLIC_BASE_URL, contraseña, Google…
# edita Caddyfile: cambia almavet.ro por tu dominio
docker compose up -d --build
```

- Caddy pide el certificado HTTPS solo (Let's Encrypt) en los puertos 80/443.
- Los datos quedan en el volumen `almavet-data`.
- Actualizar: `git pull && docker compose up -d --build`.

Con Nginx en vez de Caddy:

```nginx
server {
    listen 443 ssl http2;
    server_name almavet.ro;
    ssl_certificate     /etc/letsencrypt/live/almavet.ro/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/almavet.ro/privkey.pem;
    client_max_body_size 1m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
server {
    listen 80;
    server_name almavet.ro;
    return 301 https://$host$request_uri;
}
```

---

## Comprobación después de publicar

```bash
curl https://<tu-dominio>/api/health
# {"ok":true,"storage":"sqlite","google":{"connected":false,...},"baseUrl":"https://..."}

BASE_URL=https://<tu-dominio> ADMIN_PASSWORD='<tu contraseña>' node server/test/smoke.mjs
```

Todo debe salir en verde (las pruebas crean y borran una reserva de prueba).

---

## Lista de seguridad antes de abrir al público

- [ ] `ADMIN_PASSWORD` larga (no la de ejemplo) y `SESSION_SECRET` aleatorio.
- [ ] HTTPS activo (la cookie de sesión pasa a `Secure` sola).
- [ ] `PUBLIC_BASE_URL` y `GOOGLE_REDIRECT_URI` con `https://`.
- [ ] Volumen/`DATA_DIR` montado (la base de datos sobrevive a los redespliegues).
- [ ] Copia de seguridad: descarga `/api/admin/export.csv` de vez en cuando.
- [ ] En Google Cloud, la app OAuth en «Testing» caduca el permiso a los 7 días:
      publica la app (o añade el usuario de prueba de nuevo) si quieres que dure.

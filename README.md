# AlmaVet — Cabinet Veterinar Slobozia

Sitio web en **rumano nativo** para la clínica veterinaria AlmaVet, en Slobozia (Ialomița, Rumanía).
Sitio estático: HTML + CSS + JavaScript vanilla, sin dependencias ni build step.

**Producción:** https://nez7zu4s5urth.space.minimax.io

---

## Estructura

```
ALMAVET/
├── site/                 ← el sitio (esta es la carpeta que se despliega)
│   ├── index.html        página principal, 9 secciones en rumano
│   ├── admin.html        panel de administración de reservas
│   ├── styles.css        sistema de diseño + responsive
│   ├── script.js         calendario, reservas, estado abierto/cerrado
│   └── assets/
│       ├── logo.svg      logo vectorial (huella + cruz + "AlmaVet")
│       ├── favicon.svg   favicon optimizado 16/32/64px
│       ├── clinica-exterior.jpg
│       ├── clinica-entrada.jpg
│       └── clinica-fachada.jpg
├── .gitignore
└── README.md
```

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

---

## Funcionalidades

**Reservas online (3 pasos, flujo corto):**
1. Elige día y hora en el calendario (slots de 1 hora, 12:00–20:00)
2. Al tocar una hora **se abre directamente el formulario** — sin botones intermedios
3. Rellena: numele tău, telefon, numele animalului, tipul animalului, motivul vizitei, detalii

El calendario **salta automáticamente a la primera semana con horas libres**, así nunca
muestra una semana entera en gris.

**Estado abierto/cerrado en tiempo real:** se evalúa el día y la hora actuales.
Domingos y fuera de 12:00–20:00 muestra «Închis · Luni 12:00» en rojo. Se refresca cada 60s.

**Panel admin** (`/admin.html`): estadísticas, tabla de reservas, búsqueda,
export a CSV y eliminación de reservas.

---

## Personalización rápida

Todo lo editable está en `site/script.js` (bloque `CLINIC`):

```js
const CLINIC = {
  name: 'AlmaVet',
  phone: '+40799587066',
  whatsapp: '40799587066',
  openHour: 12,        // hora de apertura
  closeHour: 20,       // hora de cierre (último slot = closeHour - 1)
  closedDays: [0],     // 0 = domingo
};
```

- **Servicios del formulario**: `site/index.html`, `<select name="reason">`
- **Campos del formulario**: `site/index.html`, `<form id="bookingForm">`
- **Colores y tipografía**: `site/styles.css`, bloque `:root` (variables CSS)

---

## Backend

Las reservas se guardan en **`localStorage`** del navegador (`almavet_bookings_v1`),
con una función `seedDemoBookings()` que carga 13 reservas de demo en la primera visita
para que el calendario y el panel admin no se vean vacíos.

**Para producción real** hay que sustituirlo por un backend. El punto de conexión es
`loadBookings()` / `addBooking()` en `site/script.js` — basta cambiar esas dos funciones
por llamadas `fetch()` a una API y el resto del sitio sigue igual.

---

## Repositorio

GitHub (privado): **https://github.com/devopvila-hue/almavet**

- Rama `main` → código fuente del sitio (en `site/`)
- Rama `gh-pages` → el sitio en la raíz, lista para activar GitHub Pages
  (GitHub Pages no se puede activar en repos privados con plan Free)

```bash
# Publicar cambios en la rama gh-pages
git subtree push --prefix site origin gh-pages
```

---

## Hosting

Producción: https://nez7zu4s5urth.space.minimax.io

El hosting inyecta en cada página un badge flotante «Created by MiniMax Code»
y un beacon de analítica. `site/script.js` los elimina y bloquea la
telemetría en tiempo de ejecución (bloque `stripHostingBranding`).

---

## Despliegue

Sitio 100% estático: sirve la carpeta `site/` tal cual desde cualquier hosting
(Netlify, Vercel, GitHub Pages, Cloudflare Pages, nginx…).

Producción actual: https://nez7zu4s5urth.space.minimax.io

> `script.js` y `styles.css` se referencian con query string (`?v=…`) para forzar
> la recarga de caché en el navegador de los clientes tras cada actualización.

---

## Stack

HTML5 · CSS3 (custom properties, grid, flexbox) · JavaScript vanilla (ES2020) ·
SVG inline para iconos y logo. Sin frameworks, sin bundler, sin dependencias.

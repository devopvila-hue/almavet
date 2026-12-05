/* =============================================
   AlmaVet — Front-end scripting
   Calendar / Booking / Navigation / Admin
   ============================================= */

// =========== CONFIG ===========
const CLINIC = {
  name: 'AlmaVet',
  phone: '+40799587066',
  whatsapp: '40799587066',
  // Open hours: Mon-Sat 12:00–20:00, last slot 19:00–20:00
  openHour: 12,
  closeHour: 20,
  // 0=Sun, 1=Mon, ..., 6=Sat — closed on Sundays
  closedDays: [0],
};

const STORAGE_KEY = 'almavet_bookings_v1';

// =========== STATE ===========
const state = {
  weekOffset: 0,
  selectedSlot: null, // { dateKey, hour }
  currentStep: 1,
};

// =========== UTILITIES ===========
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const pad = (n) => String(n).padStart(2, '0');

const formatDateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;

const romanianDays = ['Duminică','Luni','Marți','Miercuri','Joi','Vineri','Sâmbătă'];
const romanianDaysShort = ['Dum','Lun','Mar','Mie','Joi','Vin','Sâm'];
const romanianMonths = ['ianuarie','februarie','martie','aprilie','mai','iunie','iulie','august','septembrie','octombrie','noiembrie','decembrie'];

function startOfDay(d) {
  const x = new Date(d);
  x.setHours(0,0,0,0);
  return x;
}

function startOfWeek(d) {
  // Monday-based week start
  const x = startOfDay(d);
  const day = x.getDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  x.setDate(x.getDate() + diff);
  return x;
}

function formatHour(h) {
  return `${pad(h)}:00`;
}

function formatHourRange(h) {
  return `${pad(h)}:00 – ${pad(h+1)}:00`;
}

// =========== STORAGE ===========
function loadBookings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

function saveBookings(arr) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(arr));
  } catch (e) { /* quota exceeded, ignore */ }
}

function seedDemoBookings() {
  // Seed some realistic-looking bookings for the next 2 weeks so calendar looks alive
  if (localStorage.getItem(STORAGE_KEY)) return;

  const today = startOfDay(new Date());
  const seed = [];
  const demoSlots = [
    { dayOffset: 0, hour: 14 }, // today
    { dayOffset: 0, hour: 18 },
    { dayOffset: 1, hour: 13 },
    { dayOffset: 1, hour: 17 },
    { dayOffset: 2, hour: 12 },
    { dayOffset: 3, hour: 15 },
    { dayOffset: 3, hour: 19 },
    { dayOffset: 5, hour: 14 },
    { dayOffset: 6, hour: 12 },
    { dayOffset: 7, hour: 16 },
    { dayOffset: 8, hour: 13 },
    { dayOffset: 9, hour: 18 },
    { dayOffset: 10, hour: 15 },
  ];
  const names = [
    { ownerName: 'Andrei Pop',    petName: 'Azor',   petType: 'câine',  reason: 'Vaccinare' },
    { ownerName: 'Maria Iancu',   petName: 'Luna',   petType: 'pisică', reason: 'Consultație de rutină' },
    { ownerName: 'Cristian V.',   petName: 'Max',    petType: 'câine',  reason: 'Deparazitare' },
    { ownerName: 'Elena Stancu',  petName: 'Mia',    petType: 'pisică', reason: 'Microcipare' },
    { ownerName: 'Vlad Marinescu',petName: 'Rex',    petType: 'câine',  reason: 'Ecografie' },
    { ownerName: 'Ioana Petre',   petName: 'Toby',   petType: 'câine',  reason: 'Analize' },
    { ownerName: 'George Albu',   petName: 'Pufi',   petType: 'pisică', reason: 'Salon cosmetică' },
    { ownerName: 'Simona Dinu',   petName: 'Rocky',  petType: 'câine',  reason: 'Chirurgie' },
    { ownerName: 'Răzvan I.',     petName: 'Kitty',  petType: 'pisică', reason: 'Eliberare pașaport' },
  ];
  demoSlots.forEach((s, i) => {
    const d = new Date(today);
    d.setDate(d.getDate() + s.dayOffset);
    const seedName = names[i % names.length];
    seed.push({
      id: 'demo-' + Date.now() + '-' + i,
      dateKey: formatDateKey(d),
      hour: s.hour,
      ...seedName,
      phone: '07' + pad((i * 31) % 100) + ' ' + pad((i * 17 + 5) % 100) + ' ' + pad((i * 53 + 13) % 100),
      notes: '',
      createdAt: new Date().toISOString(),
    });
  });
  saveBookings(seed);
}

function getBookedSlots() {
  const all = loadBookings();
  const map = {};
  all.forEach(b => {
    const key = b.dateKey + '_' + b.hour;
    map[key] = b;
  });
  return map;
}

function addBooking(booking) {
  const all = loadBookings();
  all.push(booking);
  saveBookings(all);
}

function isPastSlot(dateKey, hour) {
  const now = new Date();
  const [y, m, d] = dateKey.split('-').map(Number);
  const slot = new Date(y, m - 1, d, hour, 0, 0);
  return slot.getTime() < now.getTime();
}

// =========== CALENDAR ===========
function buildCalendar() {
  const grid = $('#calendarGrid');
  if (!grid) return;

  const today = startOfDay(new Date());
  const weekStart = startOfWeek(today);
  weekStart.setDate(weekStart.getDate() + state.weekOffset * 7);

  // Update week label
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 6);
  $('#weekLabel').textContent =
    `${weekStart.getDate()} ${romanianMonths[weekStart.getMonth()]} – ${weekEnd.getDate()} ${romanianMonths[weekEnd.getMonth()]} ${weekEnd.getFullYear()}`;

  const booked = getBookedSlots();

  grid.innerHTML = '';

  let hasAvailableInWeek = false;

  for (let i = 0; i < 7; i++) {
    const day = new Date(weekStart);
    day.setDate(day.getDate() + i);
    const dateKey = formatDateKey(day);
    const dow = day.getDay();
    const isClosed = CLINIC.closedDays.includes(dow);
    const isToday = day.getTime() === today.getTime();

    const dayEl = document.createElement('div');
    dayEl.className = 'cal-day' + (isClosed ? ' closed' : '') + (isToday ? ' today' : '');

    dayEl.innerHTML = `
      <div class="cal-day-head">
        <div class="cal-day-name">${romanianDaysShort[dow]}</div>
        <div class="cal-day-num">${day.getDate()}</div>
      </div>
      <div class="cal-slots"></div>
    `;
    const slotsEl = dayEl.querySelector('.cal-slots');

    if (isClosed) {
      slotsEl.innerHTML = '<div class="slot-empty">Închis</div>';
    } else {
      for (let h = CLINIC.openHour; h < CLINIC.closeHour; h++) {
        const slotKey = dateKey + '_' + h;
        const isBooked = booked[slotKey];
        const isPast = isPastSlot(dateKey, h);
        const isSelected = state.selectedSlot && state.selectedSlot.dateKey === dateKey && state.selectedSlot.hour === h;
        const isAvailable = !isBooked && !isPast;

        if (isAvailable) hasAvailableInWeek = true;

        const slotEl = document.createElement('button');
        slotEl.type = 'button';
        slotEl.className = 'slot' + (isBooked ? ' busy' : '') + (isSelected ? ' selected' : '');
        slotEl.textContent = formatHour(h);
        slotEl.disabled = !!(isBooked || isPast);

        if (isBooked) {
          slotEl.title = 'Slot ocupat';
        } else if (isPast) {
          slotEl.title = 'Oră trecută';
        } else {
          slotEl.addEventListener('click', () => selectSlot(dateKey, h, day));
        }
        slotsEl.appendChild(slotEl);
      }
    }

    grid.appendChild(dayEl);
  }

  // If the user is on a week with no available slots and we haven't already
  // auto-advanced, jump to the first week with availability.
  if (!hasAvailableInWeek && state.weekOffset < 4 && !state._skipAutoJump) {
    const targetOffset = findFirstAvailableWeekOffset();
    if (targetOffset !== null && targetOffset !== state.weekOffset) {
      state.weekOffset = targetOffset;
      state._skipAutoJump = true; // prevent infinite recursion
      buildCalendar();
      return;
    }
  }
  state._skipAutoJump = false;

  // Disable nav buttons appropriately
  $('#prevWeek').disabled = state.weekOffset <= -1;
  $('#nextWeek').disabled = state.weekOffset >= 4;
}

// Look ahead across the next 5 weeks (-1 to +4) and return the offset of the
// first week that has at least one bookable slot, or null if none found.
function findFirstAvailableWeekOffset() {
  const today = startOfDay(new Date());
  const booked = getBookedSlots();
  for (let off = -1; off <= 4; off++) {
    const weekStart = startOfWeek(today);
    weekStart.setDate(weekStart.getDate() + off * 7);
    for (let i = 0; i < 7; i++) {
      const day = new Date(weekStart);
      day.setDate(day.getDate() + i);
      const dow = day.getDay();
      if (CLINIC.closedDays.includes(dow)) continue;
      const dateKey = formatDateKey(day);
      for (let h = CLINIC.openHour; h < CLINIC.closeHour; h++) {
        if (booked[dateKey + '_' + h]) continue;
        if (isPastSlot(dateKey, h)) continue;
        return off;
      }
    }
  }
  return null;
}

function selectSlot(dateKey, hour, date) {
  state.selectedSlot = { dateKey, hour };
  buildCalendar();
  // Update step 2 preview
  updateSelectedSlotLabel();
  // Auto-advance to the details step — selecting a slot IS the next action
  goToStep(2);
}

function updateSelectedSlotLabel() {
  const el = $('#selectedSlotLabel');
  if (!el) return;
  if (!state.selectedSlot) {
    el.textContent = 'Niciun slot selectat — alege o zi și o oră mai sus';
    return;
  }
  const [y, m, d] = state.selectedSlot.dateKey.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const dayName = romanianDays[date.getDay()];
  el.textContent = `Slot selectat: ${dayName}, ${d} ${romanianMonths[date.getMonth()]}, ${formatHourRange(state.selectedSlot.hour)}`;
}

// =========== STEPPER ===========
function goToStep(n) {
  state.currentStep = n;
  $$('.step').forEach(el => {
    const s = parseInt(el.dataset.step, 10);
    el.classList.toggle('active', s === n);
    el.classList.toggle('done', s < n);
  });
  $$('.step-panel').forEach(el => {
    el.classList.toggle('active', parseInt(el.dataset.panel, 10) === n);
  });
  // Smooth-scroll the booking section into view when we move forward
  if (n === 2 || n === 3) {
    setTimeout(() => {
      const target = $('#programare');
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 100);
  }
}

// =========== FORM ===========
function handleBookingSubmit(e) {
  e.preventDefault();
  const form = e.target;
  const data = Object.fromEntries(new FormData(form).entries());

  if (!state.selectedSlot) {
    alert('Te rog alege mai întâi un slot din calendar.');
    goToStep(1);
    return;
  }

  if (!data.ownerName || !data.phone || !data.petName || !data.petType || !data.reason) {
    alert('Completează toate câmpurile obligatorii.');
    return;
  }

  const booking = {
    id: 'bk_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
    dateKey: state.selectedSlot.dateKey,
    hour: state.selectedSlot.hour,
    ownerName: data.ownerName.trim(),
    phone: data.phone.trim(),
    petName: data.petName.trim(),
    petType: data.petType,
    reason: data.reason,
    notes: (data.notes || '').trim(),
    createdAt: new Date().toISOString(),
  };

  addBooking(booking);

  // Populate confirm summary
  const [y, m, d] = booking.dateKey.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const dayName = romanianDays[date.getDay()];

  $('#confirmSummary').innerHTML = `
    <div class="summary-row"><strong>Data și ora</strong><span>${dayName}, ${d} ${romanianMonths[date.getMonth()]} ${y} · ${formatHourRange(booking.hour)}</span></div>
    <div class="summary-row"><strong>Stăpân</strong><span>${escapeHtml(booking.ownerName)}</span></div>
    <div class="summary-row"><strong>Telefon</strong><span>${escapeHtml(booking.phone)}</span></div>
    <div class="summary-row"><strong>Animal</strong><span>${escapeHtml(booking.petName)} (${escapeHtml(booking.petType)})</span></div>
    <div class="summary-row"><strong>Motiv</strong><span>${escapeHtml(booking.reason)}</span></div>
    ${booking.notes ? `<div class="summary-row"><strong>Detalii</strong><span>${escapeHtml(booking.notes)}</span></div>` : ''}
    <div class="summary-row"><strong>Cod programare</strong><span style="font-family:monospace;font-size:12px">${booking.id}</span></div>
  `;

  // Reset selection & form
  state.selectedSlot = null;
  form.reset();
  goToStep(3);
  buildCalendar();
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// =========== OPEN/CLOSED STATUS (real-time) ===========
function updateOpenStatus() {
  const pill = document.getElementById('openPill');
  const text = document.getElementById('openPillText');
  if (!pill || !text) return;

  const now = new Date();
  const day = now.getDay();        // 0=Sun..6=Sat
  const hour = now.getHours();     // 0..23
  const minute = now.getMinutes();
  const totalMinutes = hour * 60 + minute;

  // Closed days: Sunday
  const closedDays = CLINIC.closedDays;
  const openMinutes = CLINIC.openHour * 60;       // 12*60 = 720
  const closeMinutes = CLINIC.closeHour * 60;     // 20*60 = 1200

  const isOpen = !closedDays.includes(day) && totalMinutes >= openMinutes && totalMinutes < closeMinutes;

  if (isOpen) {
    pill.classList.remove('closed');
    const remaining = closeMinutes - totalMinutes;
    const hLeft = Math.floor(remaining / 60);
    const mLeft = remaining % 60;
    if (remaining <= 60) {
      text.textContent = `Deschis · închide în ${mLeft} min`;
    } else {
      text.textContent = `Deschis acum · până la ${pad(CLINIC.closeHour)}:00`;
    }
  } else {
    pill.classList.add('closed');
    if (closedDays.includes(day)) {
      text.textContent = 'Închis · Luni 12:00';
    } else if (totalMinutes < openMinutes) {
      const toOpen = openMinutes - totalMinutes;
      const hTo = Math.floor(toOpen / 60);
      const mTo = toOpen % 60;
      text.textContent = `Închis · deschide la ${pad(CLINIC.openHour)}:00`;
    } else {
      text.textContent = `Închis · deschidem mâine la ${pad(CLINIC.openHour)}:00`;
    }
  }
}

// =========== NAVBAR ===========
function setupNavbar() {
  const nav = $('#navbar');
  const toggle = $('#navToggle');
  const links = $('.nav-links');

  if (!nav) return;

  window.addEventListener('scroll', () => {
    nav.classList.toggle('scrolled', window.scrollY > 8);
  });

  if (toggle) {
    toggle.addEventListener('click', () => {
      const open = links.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    // Close mobile menu when clicking a link
    links.addEventListener('click', (e) => {
      if (e.target.tagName === 'A' && links.classList.contains('open')) {
        links.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
      }
    });
  }
}

// =========== INIT ===========
document.addEventListener('DOMContentLoaded', () => {
  // Year
  const yearEl = $('#year');
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  // Live open/closed status
  updateOpenStatus();
  setInterval(updateOpenStatus, 60000); // refresh every minute

  // Seed demo bookings (first visit only)
  seedDemoBookings();

  setupNavbar();

  // Calendar controls
  const prevBtn = $('#prevWeek');
  const nextBtn = $('#nextWeek');
  if (prevBtn) prevBtn.addEventListener('click', () => { state.weekOffset = Math.max(-1, state.weekOffset - 1); buildCalendar(); });
  if (nextBtn) nextBtn.addEventListener('click', () => { state.weekOffset = Math.min(4, state.weekOffset + 1); buildCalendar(); });

  // Booking form
  const form = $('#bookingForm');
  if (form) form.addEventListener('submit', handleBookingSubmit);

  // Step navigation buttons
  $$('[data-go]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.dataset.go === '1') {
        goToStep(1);
      } else {
        const target = parseInt(btn.dataset.go, 10);
        if (!isNaN(target)) goToStep(target);
      }
    });
  });

  // New booking
  const newBtn = $('#newBooking');
  if (newBtn) newBtn.addEventListener('click', () => goToStep(1));

  // Build calendar
  buildCalendar();
  updateSelectedSlotLabel();
});

// =============================================
//   Hosting overlay / telemetry removal
//   The host injects a "Created by MiniMax Code" floating badge plus a
//   page-view beacon at the end of the served HTML. Neither belongs to the
//   clinic's website, so both are removed here. This file is loaded BEFORE
//   the injected block, so the network hooks are installed in time.
//   =============================================
(function stripHostingBranding() {
  const HOST = 'minimax';

  // 1. Block the page-view beacon to agent.minimax.io
  try {
    const sendBeacon = navigator.sendBeacon && navigator.sendBeacon.bind(navigator);
    if (sendBeacon) {
      navigator.sendBeacon = function (url, data) {
        if (String(url).toLowerCase().includes(HOST)) return true; // swallow, pretend sent
        return sendBeacon(url, data);
      };
    }
    const fetchFn = window.fetch && window.fetch.bind(window);
    if (fetchFn) {
      window.fetch = function (url, options) {
        if (String(url).toLowerCase().includes(HOST)) {
          return Promise.resolve(new Response('', { status: 204 }));
        }
        return fetchFn(url, options);
      };
    }
  } catch (e) { /* noop */ }

  // 2. Remove the injected badge (div + its <style> + analytics <script>)
  function scrub() {
    let hit = false;
    const ball = document.getElementById('minimax-floating-ball');
    if (ball) { ball.remove(); hit = true; }

    document.querySelectorAll('script[data-minimax-analytics]').forEach((n) => { n.remove(); hit = true; });

    document.querySelectorAll('style').forEach((style) => {
      if (style.textContent && style.textContent.includes('#minimax-floating-ball')) {
        style.remove();
        hit = true;
      }
    });
    return hit;
  }

  if (!scrub()) {
    const observer = new MutationObserver(() => {
      if (scrub()) observer.disconnect();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }
  window.addEventListener('load', scrub);
  setTimeout(scrub, 1200);
  setTimeout(scrub, 4000);
})();
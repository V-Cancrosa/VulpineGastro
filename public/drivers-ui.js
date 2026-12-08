// Kierowcy bez e-maili i SMS:
// - punkt (i biuro) pokazuje kod QR, kierowca skanuje go telefonem → telefon zalogowany na 30 dni,
//   a skan potwierdza obecność na punkcie;
// - telefon kierowcy: start zmiany (stan auta) i koniec zmiany (gdzie zostało auto);
// - punkt i biuro widzą zmiany kierowców i usterki aut.
import qrcode from './vendor/qrcode.js';

const LOGIN_PARAM = 'logowanie';

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

async function api(path, init = {}) {
  const response = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init.headers },
  });
  const body = await readJson(response);
  if (!response.ok) throw new Error(body.error || `Błąd serwera (${response.status}).`);
  return body;
}

const time = (iso) => (iso ? new Date(iso).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '—');
const vehicleName = (shift) => (shift.vehicleId ? `${shift.vehicleId.replace('-', ' ').toUpperCase()}${shift.registration ? ` · ${shift.registration}` : ''}` : 'bez auta');

/**
 * Wejście z kodu QR / linku (?logowanie=…): wymienia kod na sesję i czyści adres.
 * Zwraca komunikat błędu albo null.
 */
export async function consumeLoginLink() {
  const params = new URLSearchParams(window.location.search);
  const token = params.get(LOGIN_PARAM);
  if (!token) return null;
  params.delete(LOGIN_PARAM);
  const clean = `${window.location.pathname}${params.size ? `?${params}` : ''}`;
  window.history.replaceState(null, '', clean);
  try {
    await api('/api/login-link/use', { method: 'POST', body: JSON.stringify({ token }) });
    return null;
  } catch (error) {
    return error.message;
  }
}

/** Komunikat na ekranie logowania (np. wygasły kod QR). */
export function showLoginNotice(message) {
  const error = document.querySelector('#loginError');
  if (error && message) error.textContent = message;
}

// ---------- Telefon kierowcy ----------

export function showDriverView(config) {
  for (const selector of ['#pointView', '#managerView', '.tabs']) document.querySelector(selector)?.classList.add('hidden');
  const view = document.querySelector('#driverView');
  view.classList.remove('hidden');
  document.querySelector('#driverName').textContent = config.user.label;
  const body = document.querySelector('#driverBody');
  const message = document.querySelector('#driverMessage');

  async function render() {
    let state;
    try {
      state = await api('/api/driver');
    } catch (error) {
      message.textContent = error.message;
      return;
    }
    body.replaceChildren();
    const presence = node('p', state.checkin ? 'driver-ok' : 'driver-warn',
      state.checkin
        ? `Obecność potwierdzona: ${state.checkin.locationName}, ${time(state.checkin.at)}.`
        : 'Obecność dziś niepotwierdzona. Zeskanuj kod QR na komputerze punktu.');
    body.append(presence);
    if (state.shift) body.append(endForm(state.shift));
    else body.append(startForm(state));
    if (state.lastShift && !state.shift) {
      body.append(node('p', 'driver-hint',
        `Ostatnia zmiana: ${state.lastShift.workDate}, ${vehicleName(state.lastShift)}, auto zostawione: ${state.lastShift.parkedAt}.`));
    }
  }

  function startForm(state) {
    const form = node('form', 'panel driver-form');
    form.append(node('h3', '', `Start zmiany · ${state.workDate}`));
    const location = node('select');
    location.name = 'locationId';
    location.required = true;
    for (const item of config.locations) {
      const option = node('option', '', item.name);
      option.value = item.id;
      location.append(option);
    }
    location.value = state.checkin?.locationId || state.schedule?.locationId || config.locations[0]?.id;
    const vehicle = node('select');
    vehicle.name = 'vehicleId';
    vehicle.append(Object.assign(node('option', '', 'Bez auta firmowego (własne)'), { value: '' }));
    for (const item of config.vehicles) {
      const option = node('option', '', `${item.id.replace('-', ' ').toUpperCase()} · ${item.registration}`);
      option.value = item.id;
      vehicle.append(option);
    }
    vehicle.value = state.schedule?.vehicleId || '';
    const ok = Object.assign(node('input'), { type: 'radio', name: 'mechanicalOk', value: 'tak', required: true });
    const bad = Object.assign(node('input'), { type: 'radio', name: 'mechanicalOk', value: 'nie', required: true });
    const issues = Object.assign(node('textarea'), { name: 'issues', rows: 3, maxLength: 2000, placeholder: 'Co jest nie tak? (hamulce, opona, światła, płyn, wgniecenie…)' });
    const km = Object.assign(node('input'), { name: 'km', inputMode: 'numeric', placeholder: 'np. 120500' });
    const label = (text, input) => {
      const wrapper = node('label', '', text);
      wrapper.append(input);
      return wrapper;
    };
    const radios = node('fieldset', 'driver-radios');
    radios.append(node('legend', '', 'Auto mechanicznie'));
    const okLabel = node('label', 'driver-choice ok');
    okLabel.append(ok, ' Sprawne');
    const badLabel = node('label', 'driver-choice bad');
    badLabel.append(bad, ' Usterka / coś nie tak');
    radios.append(okLabel, badLabel);
    const issuesLabel = label('Uwagi o aucie (przy usterce obowiązkowe)', issues);
    const submit = Object.assign(node('button', 'button', 'Zaczynam zmianę'), { type: 'submit' });
    form.append(label('Punkt', location), label('Auto', vehicle), radios, issuesLabel, label('Licznik km (opcjonalnie)', km), submit);
    form.addEventListener('change', () => {
      issues.required = bad.checked;
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      submit.disabled = true;
      message.textContent = '';
      try {
        await api('/api/driver/start', {
          method: 'POST',
          body: JSON.stringify({
            locationId: location.value, vehicleId: vehicle.value, mechanicalOk: ok.checked, issues: issues.value, km: km.value,
          }),
        });
        message.textContent = 'Zmiana rozpoczęta. Szerokiej drogi!';
        await render();
      } catch (error) {
        message.textContent = error.message;
      } finally {
        submit.disabled = false;
      }
    });
    return form;
  }

  function endForm(shift) {
    const form = node('form', 'panel driver-form');
    form.append(node('h3', '', `Koniec zmiany · ${shift.locationName}`));
    form.append(node('p', 'driver-hint', `Start ${time(shift.startedAt)} · ${vehicleName(shift)} · ${shift.mechanicalOk ? 'auto sprawne' : `usterka: ${shift.startIssues}`}`));
    const place = Object.assign(node('textarea'), { name: 'parkedAt', rows: 2, required: true, maxLength: 500, placeholder: 'np. parking za punktem, miejsce przy śmietniku; kluczyki w kasetce' });
    const notes = Object.assign(node('textarea'), { name: 'notes', rows: 2, maxLength: 2000, placeholder: 'Coś się stało w trakcie? (opcjonalnie)' });
    const km = Object.assign(node('input'), { name: 'km', inputMode: 'numeric', placeholder: shift.startKm !== null ? `start: ${shift.startKm}` : 'np. 120610' });
    const label = (text, input) => {
      const wrapper = node('label', '', text);
      wrapper.append(input);
      return wrapper;
    };
    const submit = Object.assign(node('button', 'button', 'Kończę zmianę'), { type: 'submit' });
    form.append(label('Gdzie zostało auto', place), label('Uwagi', notes), label('Licznik km (opcjonalnie)', km), submit);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      submit.disabled = true;
      message.textContent = '';
      try {
        await api('/api/driver/end', { method: 'POST', body: JSON.stringify({ parkedAt: place.value, notes: notes.value, km: km.value }) });
        message.textContent = 'Zmiana zakończona. Dzięki!';
        await render();
      } catch (error) {
        message.textContent = error.message;
      } finally {
        submit.disabled = false;
      }
    });
    return form;
  }

  void render();
}

// ---------- Komputer punktu i biuro ----------

function renderShiftRows(tbody, shifts, { showLocation }) {
  tbody.replaceChildren();
  if (!shifts.length) {
    const row = node('tr');
    const cell = node('td', 'empty', 'Brak zmian kierowców w tym okresie.');
    cell.colSpan = showLocation ? 7 : 6;
    row.append(cell);
    tbody.append(row);
    return;
  }
  for (const shift of shifts) {
    const row = node('tr', shift.mechanicalOk ? '' : 'driver-defect');
    const cells = [
      showLocation ? `${shift.workDate} · ${shift.locationName}` : shift.workDate,
      shift.employeeName,
      vehicleName(shift),
      `${time(shift.startedAt)}${shift.checkinAt ? ' ✓QR' : ''}`,
      shift.mechanicalOk ? `sprawne${shift.startIssues ? ` · ${shift.startIssues}` : ''}` : `⚠ ${shift.startIssues}`,
      shift.status === 'open' ? 'w trasie' : `${time(shift.endedAt)} · ${shift.parkedAt}${shift.endNotes ? ` (${shift.endNotes})` : ''}`,
    ];
    if (showLocation) {
      const km = shift.startKm !== null && shift.endKm !== null ? `${shift.endKm - shift.startKm} km` : '—';
      cells.push(km);
    }
    for (const text of cells) row.append(node('td', '', text));
    tbody.append(row);
  }
}

function showQr(container, result) {
  container.replaceChildren();
  const qr = qrcode(0, 'M');
  qr.addData(result.url);
  qr.make();
  const image = node('img', 'driver-qr');
  image.src = qr.createDataURL(6, 4);
  image.alt = `Kod QR logowania dla ${result.employeeName}`;
  const caption = node('p', 'driver-hint',
    `${result.employeeName}: zeskanuj aparatem telefonu. Kod działa do ${time(result.expiresAt)} i tylko raz.`);
  const close = Object.assign(node('button', 'small-button', 'Schowaj kod'), { type: 'button' });
  close.addEventListener('click', () => container.replaceChildren());
  container.append(image, caption, close);
}

/**
 * Panel „Kierowcy” na karcie punktu: kod QR dla wybranego kierowcy + dzisiejsze zmiany kierowców.
 * @param {object} config konfiguracja z /api/config
 * @param {() => string} currentLocationId wybrany punkt
 */
export function setUpPointDrivers(config, currentLocationId) {
  const pane = document.querySelector('[data-sheet-pane="drivers"]');
  if (!pane) return { refresh: async () => {} };
  const select = pane.querySelector('#driverQrSelect');
  const qrBox = pane.querySelector('#driverQrBox');
  const tbody = pane.querySelector('#pointDriversBody');
  const notice = pane.querySelector('#pointDriversNotice');
  for (const employee of config.employees.filter((item) => item.role === 'kierowca')) {
    const option = node('option', '', employee.name);
    option.value = employee.id;
    select.append(option);
  }
  pane.querySelector('#driverQrForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    notice.textContent = '';
    try {
      const result = await api(`/api/employees/${encodeURIComponent(select.value)}/login-link`, {
        method: 'POST', body: JSON.stringify({ locationId: currentLocationId() }),
      });
      showQr(qrBox, result);
    } catch (error) {
      notice.textContent = error.message;
    }
  });

  async function refresh() {
    const date = document.querySelector('#workDateInput')?.value;
    const query = new URLSearchParams({ locationId: currentLocationId() });
    if (date) query.set('from', date);
    try {
      renderShiftRows(tbody, await api(`/api/driver-shifts?${query}`), { showLocation: false });
    } catch (error) {
      notice.textContent = error.message;
    }
  }
  document.querySelector('[data-sheet-mode="drivers"]')?.addEventListener('click', () => void refresh());
  pane.querySelector('#refreshPointDrivers').addEventListener('click', () => void refresh());
  return { refresh };
}

/** Panel biura: zmiany kierowców z zakresu dat + link logowania do skopiowania (SMS/komunikator). */
export function setUpOfficeDrivers(config) {
  const panel = document.querySelector('#officeDriversPanel');
  if (!panel) return { refresh: async () => {} };
  const from = panel.querySelector('#officeDriversFrom');
  const to = panel.querySelector('#officeDriversTo');
  const tbody = panel.querySelector('#officeDriversBody');
  const notice = panel.querySelector('#officeDriversNotice');
  const select = panel.querySelector('#officeDriverSelect');
  const location = panel.querySelector('#officeDriverLocation');
  const qrBox = panel.querySelector('#officeQrBox');
  const today = new Date(Date.now() - 6 * 3_600_000);
  const iso = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  to.value = iso(today);
  from.value = iso(new Date(today.getTime() - 6 * 86_400_000));
  for (const employee of config.employees.filter((item) => item.role === 'kierowca')) {
    const option = node('option', '', employee.name);
    option.value = employee.id;
    select.append(option);
  }
  for (const item of config.locations) {
    const option = node('option', '', item.name);
    option.value = item.id;
    location.append(option);
  }

  async function issue(kind) {
    notice.textContent = '';
    try {
      const result = await api(`/api/employees/${encodeURIComponent(select.value)}/login-link`, {
        method: 'POST', body: JSON.stringify({ kind, locationId: location.value }),
      });
      if (kind === 'qr') {
        showQr(qrBox, result);
        return;
      }
      try {
        await navigator.clipboard.writeText(result.url);
        notice.textContent = `Skopiowano link dla ${result.employeeName} (ważny 24 h, jednorazowy). Wklej go w SMS albo komunikatorze.`;
      } catch {
        notice.textContent = `Link dla ${result.employeeName} (ważny 24 h, jednorazowy): ${result.url}`;
      }
    } catch (error) {
      notice.textContent = error.message;
    }
  }
  panel.querySelector('#officeDriverQr').addEventListener('click', () => void issue('qr'));
  panel.querySelector('#officeDriverLink').addEventListener('click', () => void issue('link'));

  async function refresh() {
    try {
      const query = new URLSearchParams({ from: from.value, to: to.value });
      renderShiftRows(tbody, await api(`/api/driver-shifts?${query}`), { showLocation: true });
    } catch (error) {
      notice.textContent = error.message;
    }
  }
  from.addEventListener('change', () => void refresh());
  to.addEventListener('change', () => void refresh());
  void refresh();
  return { refresh };
}

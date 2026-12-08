// Karta Dnia w układzie arkusza „Lista Dnia”: te same bloki, kolory i kolejność co w Google Sheets.
// Każda komórka zapisuje się sama po wyjściu z pola (Enter / Tab / kliknięcie obok),
// więc nie ma przycisków „Zapisz” i nic nie ginie przy zapisie innej sekcji.
import { formatMoney as money, formatNumber, parseLocalizedDecimal, parseTime24 } from './format.js';
import {
  doughSummary, driverBalance, DRIVER_LEDGER_MINUS, DRIVER_LEDGER_PLUS, virtualCash,
} from './sheet-model.js';

const SLOTS = [
  ['kucharz', 'Kucharz', 2],
  ['pomoc', 'Pomoc', 2],
  ['kierowca', 'Kierowca', 8],
];
export const SIZES = [['small', 'Małe'], ['medium', 'Średnie'], ['large', 'Duże']];
export const PAYMENTS = ['Gotówka', 'Karta', 'Zapłacone'];
export const SALES_ROWS = [
  ['Na miejscu / wynos', 'Default'],
  ['E-Restaurant', 'E-Restaurant'],
  ['Pyszne', 'Pyszne'],
  ['Glovo', 'Glovo'],
  ['Bolt', 'Bolt'],
  ['Wolt', 'Wolt'],
  ['Uber', 'Uber'],
  ['Strona WWW', 'Strona WWW'],
];
export const PURCHASE_CELLS = [
  ['Kartony', 'Kartony'],
  ['Gastromax', 'Pulpy · Gastromax'],
  ['Ali-Baba', 'Pulpy · Ali-Baba'],
  ['Kurczaki', 'Kurczaki'],
  ['Biedronka', 'Biedronka'],
  ['Makro', 'Makro / Selgros'],
];
const DOUGH_ROWS = 23;
const WEEKDAYS = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];
const GRID_SOURCE = 'arkusz';

let context = null;

// ---------- pomocnicze ----------
function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '' && text !== null && text !== undefined) node.textContent = text;
  return node;
}

function blank(value) {
  return value === null || value === undefined || value === '';
}

function num(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function closed() {
  return context.card()?.status === 'closed';
}

function makeId() {
  return crypto.randomUUID();
}

function workerSlots(card) {
  const slots = [];
  for (const [role, label, count] of SLOTS) {
    const workers = card.workers.filter((worker) => worker.role === role);
    const total = Math.max(count, workers.length);
    for (let index = 0; index < total; index += 1) {
      slots.push({ role, label: `${label} ${index + 1}`, index, worker: workers[index] ?? null });
    }
  }
  return slots;
}

function timeOf(value) {
  if (!value) return '';
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)) return raw.slice(11, 16);
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return '';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function addDays(date, days) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

// Dzień pracy trwa 14:00–02:00: godziny przed 6:00 należą do kolejnej daty kalendarzowej.
function toDateTime(workDate, time) {
  const hour = Number(time.slice(0, 2));
  return `${hour < 6 ? addDays(workDate, 1) : workDate}T${time}`;
}

function nowTime() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function currentWorkDate(now = new Date()) {
  const shifted = new Date(now.getTime() - 6 * 3_600_000);
  return `${shifted.getFullYear()}-${String(shifted.getMonth() + 1).padStart(2, '0')}-${String(shifted.getDate()).padStart(2, '0')}`;
}

function hours(worker) {
  if (!worker?.checkIn || !worker?.checkOut) return null;
  const start = new Date(worker.checkIn);
  let end = new Date(worker.checkOut);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  if (end < start) end = new Date(end.getTime() + 86_400_000);
  return (end - start) / 3_600_000;
}

export function parseAmount(raw, label, decimals = 2) {
  const text = String(raw ?? '').replace(/\s*zł\s*$/i, '').trim();
  if (!text) return null;
  const parsed = parseLocalizedDecimal(text, decimals);
  if (parsed === null) {
    throw new Error(`${label}: ${decimals ? 'wpisz kwotę, np. 12,50' : 'wpisz nieujemną liczbę całkowitą'}.`);
  }
  return parsed;
}

export function showNumber(value, decimals = 2) {
  if (blank(value)) return '';
  return formatNumber(value, decimals, decimals > 0);
}

// ---------- komórki ----------
function cell(className = '', text = '') {
  return el('td', className, text);
}

function labelCell(text, extra = '') {
  return el('td', `sg-label ${extra}`.trim(), text);
}

function headCell(text, span = 1, extra = '') {
  const td = el('td', `sg-head ${extra}`.trim(), text);
  if (span > 1) td.colSpan = span;
  return td;
}

function blockedCell(span = 1) {
  const td = el('td', 'sg-blocked');
  if (span > 1) td.colSpan = span;
  return td;
}

function inputCell(key, value, onCommit, { className = '', placeholder = '', inputMode = 'decimal', list = '', disabled = false, title = '' } = {}) {
  const td = el('td', `sg-input ${className}`.trim());
  const field = document.createElement('input');
  field.type = 'text';
  field.value = value ?? '';
  field.dataset.key = key;
  field.inputMode = inputMode;
  field.autocomplete = 'off';
  field.spellcheck = false;
  if (placeholder) field.placeholder = placeholder;
  if (list) field.setAttribute('list', list);
  if (title) field.title = title;
  field.setAttribute('aria-label', title || key);
  field.disabled = disabled || closed();
  field.dataset.initial = field.value;
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      moveDown(field);
    } else if (event.key === 'Escape') {
      field.value = field.dataset.initial;
      field.blur();
    }
  });
  field.addEventListener('change', () => {
    delete field.dataset.pending;
    void commit(field, onCommit);
  });
  // Tekst wpisany w trakcie zapisu innej komórki jest przenoszony do nowego pola (data-pending).
  field.addEventListener('blur', () => {
    if (field.dataset.pending && field.value !== field.dataset.initial) {
      delete field.dataset.pending;
      void commit(field, onCommit);
    }
  });
  td.append(field);
  return td;
}

function selectCell(key, value, options, onCommit, { className = '', title = '' } = {}) {
  const td = el('td', `sg-input ${className}`.trim());
  const select = document.createElement('select');
  select.dataset.key = key;
  select.setAttribute('aria-label', title || key);
  for (const [optionValue, label] of options) {
    const option = el('option', '', label);
    option.value = optionValue;
    select.append(option);
  }
  select.value = value ?? '';
  select.disabled = closed();
  select.addEventListener('change', () => commit(select, onCommit));
  td.append(select);
  return td;
}

function moveDown(field) {
  const td = field.closest('td');
  const row = td?.parentElement;
  const table = row?.closest('table');
  if (!table) {
    field.blur();
    return;
  }
  let position = 0;
  for (const item of row.children) {
    if (item === td) break;
    position += item.colSpan || 1;
  }
  const rows = [...table.rows];
  for (let index = rows.indexOf(row) + 1; index < rows.length; index += 1) {
    let offset = 0;
    for (const item of rows[index].children) {
      if (offset === position) {
        const next = item.querySelector('input:not([disabled]), select:not([disabled])');
        if (next) {
          next.focus();
          next.select?.();
          return;
        }
        break;
      }
      offset += item.colSpan || 1;
      if (offset > position) break;
    }
  }
  field.blur();
}

async function commit(field, onCommit) {
  const card = context.card();
  if (!card || card.status === 'closed') return;
  const snapshot = structuredClone(card);
  try {
    const changed = onCommit(card, field.value);
    if (changed === false) return;
    await context.save();
  } catch (error) {
    Object.assign(card, snapshot);
    field.value = field.dataset.initial ?? '';
    context.alert('Nie zapisano komórki', error.message || 'Sprawdź wpisaną wartość.');
  }
}

// ---------- zmiany w karcie ----------
function findEmployee(name, role) {
  const wanted = name.trim();
  return (context.employees() ?? []).find((employee) => employee.role === role
    && employee.name.localeCompare(wanted, 'pl', { sensitivity: 'base' }) === 0) ?? null;
}

// Wiersz wskazuje „n-tego pracownika danej roli” w aktualnej karcie, a nie stan z chwili rysowania,
// dzięki czemu szybkie wpisywanie (Tab zanim karta się przerysuje) trafia we właściwą osobę.
function slotWorker(card, slot) {
  return card.workers.filter((worker) => worker.role === slot.role)[slot.index] ?? null;
}

function requireSlotWorker(card, slot, message = 'Najpierw wpisz imię w tym wierszu.') {
  const worker = slotWorker(card, slot);
  if (!worker) throw new Error(message);
  return worker;
}

function setWorkerName(card, slot, raw) {
  const name = raw.trim();
  const existing = slotWorker(card, slot);
  if (!existing) {
    if (!name) return false;
    const employee = findEmployee(name, slot.role);
    if (employee && card.workers.some((worker) => worker.employeeId === employee.id)) {
      throw new Error(`${employee.name} jest już wpisany(a) na tej karcie.`);
    }
    const startTime = card.workDate === currentWorkDate() ? nowTime() : '14:00';
    const schedule = employee ? context.scheduleFor?.(employee.id) : null;
    card.workers.push({
      id: makeId(),
      name: employee?.name ?? name,
      employeeId: employee?.id ?? '',
      role: slot.role,
      checkIn: toDateTime(card.workDate, startTime),
      checkOut: '',
      scheduledDate: schedule?.workDate || '',
      scheduledStart: schedule?.scheduledStart || '',
      scheduleId: schedule?.id || '',
      vehicleId: slot.role === 'kierowca' ? (schedule?.vehicleId || '') : '',
      trips: 0,
      vehicleChecks: {},
    });
    return true;
  }
  if (!name) {
    if (!window.confirm(`Usunąć ${existing.name} z karty? Zniknie też jego tankowanie i bilans.`)) {
      return false;
    }
    card.workers = card.workers.filter((worker) => worker.id !== existing.id);
    card.fuel = card.fuel.filter((item) => item.workerId !== existing.id);
    return true;
  }
  const worker = existing;
  const employee = findEmployee(name, slot.role);
  worker.name = employee?.name ?? name;
  worker.employeeId = employee?.id ?? '';
  return true;
}

function workerById(card, id) {
  const worker = card.workers.find((item) => item.id === id);
  if (!worker) throw new Error('Najpierw wpisz imię w tym wierszu.');
  return worker;
}

function setWorkerTime(card, slot, field, raw) {
  const worker = requireSlotWorker(card, slot);
  const text = raw.trim();
  if (!text) {
    if (field === 'checkIn') throw new Error('Godzina wejścia jest wymagana.');
    worker.checkOut = '';
    return true;
  }
  const time = parseTime24(text.length === 4 && !text.includes(':') ? `${text.slice(0, 2)}:${text.slice(2)}` : text);
  if (!time) throw new Error('Wpisz godzinę jako GG:MM, np. 14:00 albo 01:30.');
  worker[field] = toDateTime(card.workDate, time);
  return true;
}

function setWorkerNumber(card, slot, key, raw, label, decimals = 2) {
  const worker = requireSlotWorker(card, slot);
  const value = parseAmount(raw, label, decimals);
  if (key === 'trips') worker.trips = value ?? 0;
  else worker[key] = value;
  if (key.startsWith('odometer') && !blank(worker.odometerStart) && !blank(worker.odometerEnd)
      && Number(worker.odometerEnd) < Number(worker.odometerStart)) {
    throw new Error('Przebieg końcowy nie może być mniejszy niż początkowy.');
  }
  return true;
}

export function fuelSplit(card, workerId) {
  const entries = card.fuel.filter((item) => item.workerId === workerId);
  const petrol = entries.reduce((sum, item) => sum + (item.fuelType === 'lpg' ? 0
    : item.fuelType === 'both' ? num(item.petrolAmount) : num(item.amount)), 0);
  const lpg = entries.reduce((sum, item) => sum + (item.fuelType === 'lpg' ? num(item.amount)
    : item.fuelType === 'both' ? num(item.lpgAmount) : 0), 0);
  const fromForms = entries.some((item) => item.source !== GRID_SOURCE);
  return { petrol: round2(petrol), lpg: round2(lpg), fromForms };
}

function setFuel(card, slot, fuelType, raw) {
  const driver = requireSlotWorker(card, slot, 'Najpierw wpisz kierowcę w tym wierszu.');
  if (card.fuel.some((item) => item.workerId === driver.id && item.source !== GRID_SOURCE)) {
    throw new Error('Ten kierowca ma tankowania z faktur — zmień je w zakładce „Formularze”.');
  }
  const amount = parseAmount(raw, fuelType === 'lpg' ? 'Tankowanie LPG' : 'Tankowanie PB');
  card.fuel = card.fuel.filter((item) => !(item.workerId === driver.id && item.source === GRID_SOURCE && item.fuelType === fuelType));
  if (amount) {
    card.fuel.push({
      id: makeId(),
      workerId: driver.id,
      fuelType,
      fuelTypeLabel: fuelType === 'lpg' ? 'LPG' : 'Benzyna',
      amount,
      liters: null,
      invoiceNumber: '',
      source: GRID_SOURCE,
    });
  }
  return true;
}

export function purchaseSum(card, vendor) {
  const entries = card.purchases.filter((item) => item.vendor === vendor);
  return {
    total: round2(entries.reduce((sum, item) => sum + num(item.amount), 0)),
    fromForms: entries.some((item) => item.source !== GRID_SOURCE),
  };
}

export function setPurchase(card, vendor, raw) {
  const amount = parseAmount(raw, `Zakupy ${vendor}`);
  card.purchases = card.purchases.filter((item) => !(item.vendor === vendor && item.source === GRID_SOURCE));
  if (amount) {
    card.purchases.push({
      id: makeId(),
      vendor,
      amount,
      buyer: '',
      paidFrom: 'point_cash',
      paidFromLabel: 'Kasa punktu',
      receiptNumber: '',
      source: GRID_SOURCE,
    });
  }
  return true;
}

export function salesCell(card, channel, payment) {
  const entries = card.sales.filter((sale) => sale.channel === channel && sale.payment === payment);
  if (!entries.length) return { amount: null, count: null };
  return {
    amount: round2(entries.reduce((sum, sale) => sum + num(sale.amount), 0)),
    count: entries.reduce((sum, sale) => sum + num(sale.count), 0),
  };
}

export function setSales(card, channel, payment, key, raw) {
  const current = salesCell(card, channel, payment);
  const value = parseAmount(raw, key === 'amount' ? `Utarg ${channel} (${payment})` : `Ilość ${channel} (${payment})`, key === 'amount' ? 2 : 0);
  const next = { ...current, [key]: value };
  card.sales = card.sales.filter((sale) => !(sale.channel === channel && sale.payment === payment));
  if (!blank(next.amount) || num(next.count) > 0) {
    card.sales.push({ id: makeId(), channel, payment, amount: num(next.amount), count: num(next.count) });
  }
  return true;
}

export function setDough(card, index, size, raw) {
  const value = parseAmount(raw, `Wsad ${index + 1}`, 0) ?? 0;
  if (index < card.doughBatches.length) {
    card.doughBatches[index][size] = value;
    const batch = card.doughBatches[index];
    if (index === card.doughBatches.length - 1 && !num(batch.small) && !num(batch.medium) && !num(batch.large)) {
      card.doughBatches.pop();
    }
    return true;
  }
  if (!value) return false;
  while (card.doughBatches.length < index) {
    card.doughBatches.push({ id: makeId(), small: 0, medium: 0, large: 0, label: `Wsad ${card.doughBatches.length + 1}` });
  }
  card.doughBatches.push({ id: makeId(), small: 0, medium: 0, large: 0, [size]: value, label: `Wsad ${index + 1}` });
  return true;
}

export function setDoughStock(card, part, size, raw, label) {
  const value = parseAmount(raw, label, 0);
  const stock = structuredClone(card.doughStock ?? { start: {}, staff: {}, end: {} });
  stock[part] = { ...(stock[part] ?? {}), [size]: value };
  card.doughStock = stock;
  return true;
}

export function setField(card, key, raw, label) {
  card[key] = parseAmount(raw, label);
  return true;
}

export function setLedger(card, workerId, key, raw, label) {
  const worker = workerById(card, workerId);
  const value = parseAmount(raw, label);
  if (key === 'advance') worker.advance = value;
  else worker.ledger = { ...(worker.ledger ?? {}), [key]: value };
  return true;
}

// ---------- bloki ----------
function table(className, colWidths) {
  const tableEl = el('table', `sg-table ${className}`.trim());
  if (colWidths) {
    const group = el('colgroup');
    for (const width of colWidths) {
      const col = el('col');
      if (width) col.style.width = width;
      group.append(col);
    }
    tableEl.append(group);
  }
  return tableEl;
}

function renderTitle(card) {
  const bar = el('div', 'sg-title');
  const [year, month, day] = card.workDate.split('-');
  const weekday = WEEKDAYS[new Date(`${card.workDate}T12:00:00Z`).getUTCDay()];
  bar.append(
    el('span', 'sg-title-date', `${day}/${month}/${year}`),
    el('span', 'sg-title-day', weekday),
    el('span', 'sg-title-point', context.locationName(card.locationId)),
  );
  if (card.status === 'closed') bar.append(el('span', 'sg-title-closed', 'Zamknięta'));
  return bar;
}

function renderCrew(card) {
  const vehicles = context.vehicles() ?? [];
  const tableEl = table('sg-crew', ['84px', '', '54px', '54px', '68px', '74px', '50px', '98px', '78px', '78px', '72px', '72px']);
  const head1 = el('tr');
  head1.append(headCell('Ekipa', 6), headCell('Kierowcy — auto i tankowanie', 6, 'sg-head-dark'));
  const head2 = el('tr', 'sg-subhead');
  for (const text of ['', 'Imię', 'Od', 'Do', 'Czas pracy', 'Zaliczka', 'Kursy', 'Num. Rej', 'Przebieg P.', 'Przebieg K.', 'Tank. PB', 'Tank. LPG']) {
    head2.append(labelCell(text));
  }
  tableEl.append(head1, head2);
  const roleNames = SLOTS.map(([role]) => role);
  for (const slot of workerSlots(card)) {
    const row = el('tr', slot.index === 0 && slot.role !== roleNames[0] ? 'sg-group-start' : '');
    const worker = slot.worker;
    const keyBase = `crew-${slot.role}-${slot.index}`;
    row.append(labelCell(slot.label));
    row.append(inputCell(`${keyBase}-name`, worker?.name ?? '', (target, raw) => setWorkerName(target, slot, raw), {
      inputMode: 'text', list: `sg-employees-${slot.role}`, className: 'sg-text', title: `${slot.label}: imię`,
    }));
    row.append(inputCell(`${keyBase}-in`, timeOf(worker?.checkIn), (target, raw) => setWorkerTime(target, slot, 'checkIn', raw), {
      inputMode: 'numeric', placeholder: worker ? '--:--' : '', title: `${slot.label}: od`,
    }));
    row.append(inputCell(`${keyBase}-out`, timeOf(worker?.checkOut), (target, raw) => setWorkerTime(target, slot, 'checkOut', raw), {
      inputMode: 'numeric', placeholder: worker ? '--:--' : '', title: `${slot.label}: do`,
    }));
    const worked = hours(worker);
    row.append(cell('sg-computed', worked === null ? '' : `${formatNumber(worked)} h`));
    if (slot.role === 'kierowca') {
      row.append(blockedCell());
      row.append(inputCell(`${keyBase}-trips`, worker?.trips ? String(worker.trips) : '', (target, raw) => setWorkerNumber(target, slot, 'trips', raw, 'Kursy', 0), {
        inputMode: 'numeric', disabled: !worker, title: `${slot.label}: kursy`,
      }));
      if (worker) {
        const options = [['', '—'], ...vehicles.map((vehicle) => [vehicle.id, vehicle.registration])];
        row.append(selectCell(`${keyBase}-car`, worker.vehicleId || '', options, (target, value) => {
          workerById(target, worker.id).vehicleId = value;
          return true;
        }, { className: 'sg-car', title: `${slot.label}: auto` }));
      } else {
        row.append(cell('sg-car'));
      }
      row.append(inputCell(`${keyBase}-odo1`, showNumber(worker?.odometerStart, 0), (target, raw) => setWorkerNumber(target, slot, 'odometerStart', raw, 'Przebieg P.', 0), {
        inputMode: 'numeric', disabled: !worker, title: `${slot.label}: przebieg początkowy`,
      }));
      row.append(inputCell(`${keyBase}-odo2`, showNumber(worker?.odometerEnd, 0), (target, raw) => setWorkerNumber(target, slot, 'odometerEnd', raw, 'Przebieg K.', 0), {
        inputMode: 'numeric', disabled: !worker, title: `${slot.label}: przebieg końcowy`,
      }));
      const fuel = worker ? fuelSplit(card, worker.id) : { petrol: 0, lpg: 0, fromForms: false };
      const fuelLocked = !worker || fuel.fromForms;
      const lockTitle = fuel.fromForms ? 'Tankowanie z faktur — zmień je w zakładce „Formularze”.' : '';
      row.append(inputCell(`${keyBase}-pb`, fuel.petrol ? showNumber(fuel.petrol) : '', (target, raw) => setFuel(target, slot, 'petrol', raw), {
        disabled: fuelLocked, title: lockTitle || `${slot.label}: tankowanie PB`,
      }));
      row.append(inputCell(`${keyBase}-lpg`, fuel.lpg ? showNumber(fuel.lpg) : '', (target, raw) => setFuel(target, slot, 'lpg', raw), {
        disabled: fuelLocked, title: lockTitle || `${slot.label}: tankowanie LPG`,
      }));
    } else {
      row.append(inputCell(`${keyBase}-adv`, showNumber(worker?.advance), (target, raw) => setWorkerNumber(target, slot, 'advance', raw, 'Zaliczka'), {
        disabled: !worker, title: `${slot.label}: zaliczka`,
      }));
      row.append(blockedCell(6));
    }
    tableEl.append(row);
  }
  return tableEl;
}

function renderCashStart(card) {
  const tableEl = table('sg-cash', ['50%', '50%']);
  const head = el('tr');
  head.append(headCell('Kasa – start', 2, 'sg-head-dark'));
  const row = el('tr');
  row.append(labelCell('Stan z wczoraj'), inputCell('cash-prev', showNumber(card.previousCash), (target, raw) => setField(target, 'previousCash', raw, 'Kasa – start'), { title: 'Kasa – start' }));
  const cheeseHead = el('tr');
  cheeseHead.append(headCell('Stan sera', 2));
  const cheese1 = el('tr');
  cheese1.append(labelCell('Początek'), inputCell('cheese-start', showNumber(card.cheeseStart), (target, raw) => setField(target, 'cheeseStart', raw, 'Stan sera – początek'), { title: 'Stan sera – początek' }));
  const cheese2 = el('tr');
  cheese2.append(labelCell('Koniec'), inputCell('cheese-end', showNumber(card.cheeseEnd), (target, raw) => setField(target, 'cheeseEnd', raw, 'Stan sera – koniec'), { title: 'Stan sera – koniec' }));
  tableEl.append(head, row, cheeseHead, cheese1, cheese2);
  return tableEl;
}

function renderPurchases(card) {
  const tableEl = table('sg-purchases', ['55%', '45%']);
  const head = el('tr');
  head.append(headCell('Zakupy i kasa', 2));
  tableEl.append(head);
  const sub = el('tr', 'sg-subhead');
  sub.append(labelCell(''), labelCell('Kwota'));
  tableEl.append(sub);
  for (const [vendor, label] of PURCHASE_CELLS) {
    const { total, fromForms } = purchaseSum(card, vendor);
    const row = el('tr');
    row.append(labelCell(label));
    row.append(inputCell(`buy-${vendor}`, total ? showNumber(total) : '', (target, raw) => setPurchase(target, vendor, raw), {
      disabled: fromForms, title: fromForms ? 'Zakup z dokumentem — zmień go w zakładce „Formularze”.' : `Zakupy: ${label}`,
    }));
    tableEl.append(row);
  }
  const owner = round2((card.ownerCash ?? []).reduce((sum, item) => sum + num(item.amount), 0));
  const rows = [
    ['Kwota zabrana', inputCell('cash-taken', showNumber(card.cashTaken), (target, raw) => setField(target, 'cashTaken', raw, 'Kwota zabrana'), { title: 'Kwota zabrana' })],
    ['Kwota dołożona', cell('sg-computed', money(owner))],
    ['Wypłaty', inputCell('cash-payouts', showNumber(card.cashPayouts), (target, raw) => setField(target, 'cashPayouts', raw, 'Wypłaty'), { title: 'Wypłaty z kasetki' })],
  ];
  for (const [label, valueCell] of rows) {
    const row = el('tr');
    row.append(labelCell(label), valueCell);
    tableEl.append(row);
  }
  return tableEl;
}

function renderDough(card) {
  const tableEl = table('sg-dough', ['34%', '22%', '22%', '22%']);
  const head = el('tr');
  head.append(headCell('Ciasto', 4));
  const sub = el('tr', 'sg-subhead');
  sub.append(blockedCell(), ...SIZES.map(([, label]) => labelCell(label)));
  tableEl.append(head, sub);
  const rows = Math.max(DOUGH_ROWS, card.doughBatches.length + 1);
  for (let index = 0; index < rows; index += 1) {
    const batch = card.doughBatches[index];
    const row = el('tr');
    row.append(labelCell(`Wsad ${index + 1}`));
    for (const [size, label] of SIZES) {
      row.append(inputCell(`dough-${index}-${size}`, batch && num(batch[size]) ? String(batch[size]) : '', (target, raw) => setDough(target, index, size, raw), {
        inputMode: 'numeric', title: `Wsad ${index + 1}: ${label}`,
      }));
    }
    tableEl.append(row);
  }
  const summary = doughSummary(card);
  const stock = card.doughStock ?? {};
  const totalRow = el('tr', 'sg-total');
  totalRow.append(labelCell('Razem'), ...SIZES.map(([size]) => cell('sg-computed', String(summary.made[size]))));
  tableEl.append(totalRow);
  for (const [part, label] of [['start', 'Stan start'], ['staff', 'Pizza prac.']]) {
    const row = el('tr');
    row.append(labelCell(label));
    for (const [size, sizeLabel] of SIZES) {
      row.append(inputCell(`dough-${part}-${size}`, blank(stock[part]?.[size]) ? '' : String(stock[part][size]), (target, raw) => setDoughStock(target, part, size, raw, `${label} – ${sizeLabel}`), {
        inputMode: 'numeric', className: 'sg-grey', title: `${label}: ${sizeLabel}`,
      }));
    }
    tableEl.append(row);
  }
  const usedRow = el('tr');
  usedRow.append(labelCell('Zeszło'), ...SIZES.map(([size]) => cell('sg-computed', summary.used[size] === null ? '' : String(summary.used[size]))));
  tableEl.append(usedRow);
  const endRow = el('tr');
  endRow.append(labelCell('Stan koniec'));
  for (const [size, sizeLabel] of SIZES) {
    endRow.append(inputCell(`dough-end-${size}`, blank(stock.end?.[size]) ? '' : String(stock.end[size]), (target, raw) => setDoughStock(target, 'end', size, raw, `Stan koniec – ${sizeLabel}`), {
      inputMode: 'numeric', className: 'sg-grey', title: `Stan koniec: ${sizeLabel}`,
    }));
  }
  tableEl.append(endRow);
  return tableEl;
}

function renderDrivers(card) {
  const drivers = workerSlots(card).filter((slot) => slot.role === 'kierowca');
  const tableEl = table('sg-drivers', ['104px', ...drivers.map(() => '')]);
  const head = el('tr');
  head.append(headCell('Bilans kierowców', drivers.length + 1));
  const names = el('tr', 'sg-subhead');
  names.append(labelCell(''), ...drivers.map((slot) => labelCell(slot.worker?.name || slot.label)));
  tableEl.append(head, names);
  const ledgerRow = (key, label) => {
    const row = el('tr');
    row.append(labelCell(label));
    for (const slot of drivers) {
      const value = key === 'advance' ? slot.worker?.advance : slot.worker?.ledger?.[key];
      row.append(inputCell(`bal-${slot.index}-${key}`, showNumber(value), (target, raw) => setLedger(target, slot.worker.id, key, raw, `${label} (${slot.worker.name})`), {
        disabled: !slot.worker, title: `${label}: ${slot.worker?.name || slot.label}`,
      }));
    }
    tableEl.append(row);
  };
  for (const { key, label } of DRIVER_LEDGER_PLUS) ledgerRow(key, label);
  for (const { key, label } of DRIVER_LEDGER_MINUS.filter((item) => item.key !== 'parking')) ledgerRow(key, label);
  const fuelRow = el('tr');
  fuelRow.append(labelCell('Tankowanie'));
  for (const slot of drivers) fuelRow.append(slot.worker ? cell('sg-computed', money(driverBalance(slot.worker, card).fuel)) : blockedCell());
  tableEl.append(fuelRow);
  ledgerRow('parking', 'Parking');
  ledgerRow('advance', 'Zaliczka');
  const totalRow = el('tr', 'sg-total');
  totalRow.append(labelCell('Do oddania'));
  for (const slot of drivers) totalRow.append(cell('sg-computed', slot.worker ? money(driverBalance(slot.worker, card).handOver) : ''));
  tableEl.append(totalRow);
  return tableEl;
}

function renderSales(card) {
  const tableEl = table('sg-sales', ['100px', '60px', '110px', '', '', '', '', '', '']);
  const head = el('tr');
  head.append(headCell('Podsumowanie — sprzedaż', 9));
  const sub1 = el('tr', 'sg-subhead');
  sub1.append(labelCell('Razem'), labelCell(''), headCell('', 1, 'sg-head-bright'), labelCell('Utarg'), labelCell(''), labelCell(''), labelCell('Ilość'), labelCell(''), labelCell(''));
  const sub2 = el('tr', 'sg-subhead');
  sub2.append(labelCell('Utarg'), labelCell('Ilość'), labelCell('Kanał'), ...PAYMENTS.map((payment) => labelCell(payment)), ...PAYMENTS.map((payment) => labelCell(payment)));
  tableEl.append(head, sub1, sub2);
  const totals = { amount: Object.fromEntries(PAYMENTS.map((payment) => [payment, 0])), count: Object.fromEntries(PAYMENTS.map((payment) => [payment, 0])) };
  for (const [channel, label] of SALES_ROWS) {
    const cells = PAYMENTS.map((payment) => salesCell(card, channel, payment));
    const hasData = cells.some((item) => item.amount !== null);
    if (['Uber', 'Strona WWW'].includes(channel) && !hasData) continue;
    const row = el('tr');
    const amount = round2(cells.reduce((sum, item) => sum + num(item.amount), 0));
    const count = cells.reduce((sum, item) => sum + num(item.count), 0);
    row.append(cell('sg-computed', money(amount)), cell('sg-computed', String(count)), labelCell(label));
    PAYMENTS.forEach((payment, index) => {
      totals.amount[payment] += num(cells[index].amount);
      row.append(inputCell(`sale-${channel}-${payment}-a`, blank(cells[index].amount) ? '' : showNumber(cells[index].amount), (target, raw) => setSales(target, channel, payment, 'amount', raw), {
        title: `Utarg ${label}: ${payment}`,
      }));
    });
    PAYMENTS.forEach((payment, index) => {
      totals.count[payment] += num(cells[index].count);
      row.append(inputCell(`sale-${channel}-${payment}-c`, cells[index].count ? String(cells[index].count) : '', (target, raw) => setSales(target, channel, payment, 'count', raw), {
        inputMode: 'numeric', title: `Ilość ${label}: ${payment}`,
      }));
    });
    tableEl.append(row);
  }
  const total = el('tr', 'sg-sum');
  const sumAmount = round2(PAYMENTS.reduce((sum, payment) => sum + totals.amount[payment], 0));
  const sumCount = PAYMENTS.reduce((sum, payment) => sum + totals.count[payment], 0);
  total.append(cell('', money(sumAmount)), cell('', String(sumCount)), cell('sg-sum-label', 'Razem'),
    ...PAYMENTS.map((payment) => cell('', money(totals.amount[payment]))),
    ...PAYMENTS.map((payment) => cell('', String(totals.count[payment]))));
  tableEl.append(total);
  return tableEl;
}

function renderCashBox(card) {
  const tableEl = table('sg-cashbox', ['50%', '50%']);
  const head = el('tr');
  head.append(headCell('Stan kasetki', 2));
  tableEl.append(head);
  const virtual = virtualCash(card);
  const cooks = card.workers.filter((worker) => worker.role === 'kucharz');
  const rows = [
    ['Wirtualny', cell('sg-computed sg-strong', virtual === null ? 'wpisz kasę – start' : money(virtual))],
    ['Przeliczona', inputCell('cash-counted', showNumber(card.countedCash), (target, raw) => setField(target, 'countedCash', raw, 'Kasetka przeliczona'), { title: 'Kasetka przeliczona' })],
    ['Różnica', cell('sg-computed', virtual === null || blank(card.countedCash) ? '' : money(round2(num(card.countedCash) - virtual)))],
    ['Potwierdza (kucharz)', selectCell('cash-verified', card.cashVerifiedBy || '', [['', '—'], ...cooks.map((cook) => [cook.name, cook.name])], (target, value) => {
      target.cashVerifiedBy = value;
      return true;
    }, { title: 'Kasetkę potwierdza kucharz' })],
  ];
  for (const [label, valueCell] of rows) {
    const row = el('tr');
    row.append(labelCell(label, 'sg-label-dark'), valueCell);
    tableEl.append(row);
  }
  return tableEl;
}

function employeeLists() {
  const box = el('div', 'sg-lists');
  for (const [role] of SLOTS) {
    const list = el('datalist');
    list.id = `sg-employees-${role}`;
    for (const employee of (context.employees() ?? []).filter((item) => item.role === role)) {
      const option = el('option');
      option.value = employee.name;
      list.append(option);
    }
    box.append(list);
  }
  return box;
}

// ---------- API modułu ----------
export function setUpSheetGrid(options) {
  context = options;
}

export function renderSheetGrid(card) {
  const root = document.querySelector('#sheetGrid');
  if (!root || !context || !card) return;
  const active = document.activeElement;
  const focus = active && root.contains(active) && active.dataset.key
    ? { key: active.dataset.key, value: active.value, start: active.selectionStart, end: active.selectionEnd, dirty: active.value !== active.dataset.initial }
    : null;

  const layout = el('div', 'sg-layout');
  const main = el('div', 'sg-main');
  const side = el('div', 'sg-side');
  main.append(renderCrew(card));
  const middle = el('div', 'sg-row');
  middle.append(renderPurchases(card));
  main.append(middle, renderDrivers(card), renderSales(card));
  side.append(renderCashStart(card), renderDough(card), renderCashBox(card));
  layout.append(main, side);
  root.replaceChildren(renderTitle(card), layout, employeeLists());

  if (focus) {
    const target = root.querySelector(`[data-key="${CSS.escape(focus.key)}"]`);
    if (target && !target.disabled) {
      if (focus.dirty && target.tagName === 'INPUT') {
        target.value = focus.value;
        target.dataset.pending = '1';
      }
      target.focus();
      if (focus.dirty && target.setSelectionRange && focus.start !== null && focus.start !== undefined) {
        try { target.setSelectionRange(focus.start, focus.end); } catch { /* pole bez zaznaczania */ }
      } else {
        target.select?.(); // jak w arkuszu: pisanie w zaznaczonej komórce zastępuje jej zawartość
      }
    }
  }
}

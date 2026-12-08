// Nowa Karta Dnia: prowadzi kucharza przez dzień zamiast odwzorowywać arkusz.
// 1. Start: kucharz wybiera swoje imię → karta się tworzy, wejście zaokrąglone do 5 minut.
// 2. Otwarcie: kasetka (wymagana — bez niej reszta karty jest zablokowana), kulki ciasta i ser (opcjonalnie).
// 3. Załoga: tylko obecne osoby, dodawane przyciskiem; zmiana stanowiska przyciskiem przy osobie.
// 4. Sprzedaż, zakupy, ciasto, zamknięcie kasetki.
// Okienko alertów (prawy dolny róg) jest widoczne w każdej zakładce; kliknięcie przenosi do pola.
// Każde pole zapisuje się samo po wyjściu z niego. Stary, niebieski widok arkusza można włączyć przełącznikiem.
import { formatMoney as money, formatNumber, parseTime24 } from './format.js';
import {
  doughSummary, driverBalance, DRIVER_LEDGER_MINUS, DRIVER_LEDGER_PLUS, virtualCash,
} from './sheet-model.js';
import {
  currentWorkDate, fuelSplit, parseAmount, PAYMENTS, PURCHASE_CELLS, purchaseSum, SALES_ROWS, salesCell,
  setDough, setDoughStock, setField, setLedger, setPurchase, setSales, showNumber, SIZES,
} from './sheet-grid.js';
import {
  addPerson, cardIssues, closingDifference, crewByRole, dayStarted, finishPerson, hoursOf, openingDifference,
  removePerson, ROLES, roleLabel, roundedTime, startDay, switchRole, timeOf, toDateTime,
} from './day-card-model.js';

const WEEKDAYS = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];
const SOURCE = 'arkusz';
const VIEW_KEY = 'vg-card-view';

let context = null;

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '' && text !== null && text !== undefined) node.textContent = text;
  return node;
}

function button(text, className, onClick, { title = '' } = {}) {
  const node = el('button', className, text);
  node.type = 'button';
  if (title) node.title = title;
  node.addEventListener('click', onClick);
  return node;
}

function closed() {
  return context.card()?.status === 'closed';
}

function isToday(card) {
  return card.workDate === currentWorkDate();
}

/** Godzina „teraz” dla dzisiejszej karty, a dla karty z przeszłości — wpisana ręcznie domyślna. */
function defaultTime(card, fallback = '14:00') {
  return isToday(card) ? roundedTime() : fallback;
}

function parseTimeInput(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  const time = parseTime24(text.length === 4 && !text.includes(':') ? `${text.slice(0, 2)}:${text.slice(2)}` : text);
  if (!time) throw new Error('Wpisz godzinę jako GG:MM, np. 14:00 albo 01:30.');
  return time;
}

// ---------- zapis ----------
async function change(mutate, failTitle = 'Nie zapisano zmiany') {
  const card = context.card();
  if (!card || card.status === 'closed') return false;
  const snapshot = structuredClone(card);
  try {
    if (mutate(card) === false) return false;
    await context.save();
    return true;
  } catch (error) {
    Object.assign(card, snapshot);
    context.alert(failTitle, error.message || 'Sprawdź wpisaną wartość.');
    renderDayCard(card);
    return false;
  }
}

function input(key, value, onCommit, { label = '', placeholder = '', inputMode = 'decimal', list = '', disabled = false, wide = false, suffix = '' } = {}) {
  const wrap = el('label', `dc-field${wide ? ' dc-field-wide' : ''}`);
  if (label) wrap.append(el('span', 'dc-field-label', label));
  const box = el('span', 'dc-input-box');
  const field = document.createElement('input');
  field.type = 'text';
  field.value = value ?? '';
  field.dataset.key = key;
  field.dataset.initial = field.value;
  field.inputMode = inputMode;
  field.autocomplete = 'off';
  field.spellcheck = false;
  if (placeholder) field.placeholder = placeholder;
  if (list) field.setAttribute('list', list);
  field.setAttribute('aria-label', label || key);
  field.disabled = disabled || closed();
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      field.blur();
    } else if (event.key === 'Escape') {
      field.value = field.dataset.initial;
      field.blur();
    }
  });
  field.addEventListener('change', () => {
    void change((card) => onCommit(card, field.value), `Nie zapisano: ${label || 'pole'}`);
  });
  box.append(field);
  if (suffix) box.append(el('span', 'dc-suffix', suffix));
  wrap.append(box);
  return wrap;
}

function select(key, value, options, onCommit, { label = '', disabled = false } = {}) {
  const wrap = el('label', 'dc-field');
  if (label) wrap.append(el('span', 'dc-field-label', label));
  const node = document.createElement('select');
  node.dataset.key = key;
  for (const [optionValue, text] of options) {
    const option = el('option', '', text);
    option.value = optionValue;
    node.append(option);
  }
  node.value = value ?? '';
  node.disabled = disabled || closed();
  node.addEventListener('change', () => {
    void change((card) => onCommit(card, node.value), `Nie zapisano: ${label || 'pole'}`);
  });
  wrap.append(node);
  return wrap;
}

function readout(label, value, className = '') {
  const wrap = el('div', `dc-field dc-readout ${className}`.trim());
  wrap.append(el('span', 'dc-field-label', label), el('strong', '', value));
  return wrap;
}

function panel(title, issueKey, extraClass = '') {
  const section = el('section', `dc-panel ${extraClass}`.trim());
  if (issueKey) section.dataset.issue = issueKey;
  const head = el('header', 'dc-panel-head');
  head.append(el('h3', '', title));
  section.append(head);
  return section;
}

// ---------- osoby ----------
function employeesFor(role) {
  return (context.employees() ?? []).filter((employee) => employee.role === role);
}

function resolvePerson(name, role) {
  const wanted = name.trim();
  const all = context.employees() ?? [];
  const employee = all.find((item) => item.role === role && item.name.localeCompare(wanted, 'pl', { sensitivity: 'base' }) === 0)
    ?? all.find((item) => item.name.localeCompare(wanted, 'pl', { sensitivity: 'base' }) === 0);
  return { name: employee?.name ?? wanted, employeeId: employee?.id ?? '' };
}

function datalist(id, role) {
  const list = el('datalist');
  list.id = id;
  for (const employee of employeesFor(role)) {
    const option = el('option');
    option.value = employee.name;
    list.append(option);
  }
  return list;
}

function workerOf(card, id) {
  const worker = card.workers.find((item) => item.id === id);
  if (!worker) throw new Error('Tej osoby nie ma już na karcie.');
  return worker;
}

function setWorkerTime(card, id, key, raw) {
  const worker = workerOf(card, id);
  const time = parseTimeInput(raw);
  if (!time) {
    if (key === 'checkIn') throw new Error('Godzina wejścia jest wymagana.');
    worker.checkOut = '';
    return true;
  }
  worker[key] = toDateTime(card.workDate, time);
  return true;
}

function setWorkerNumber(card, id, key, raw, label, decimals = 2) {
  const worker = workerOf(card, id);
  const value = parseAmount(raw, label, decimals);
  worker[key] = key === 'trips' ? (value ?? 0) : value;
  if (key.startsWith('odometer') && worker.odometerStart != null && worker.odometerEnd != null
      && worker.odometerStart !== '' && worker.odometerEnd !== '' && Number(worker.odometerEnd) < Number(worker.odometerStart)) {
    throw new Error('Przebieg końcowy nie może być mniejszy niż początkowy.');
  }
  return true;
}

function setFuel(card, id, fuelType, raw) {
  const driver = workerOf(card, id);
  if (card.fuel.some((item) => item.workerId === driver.id && item.source !== SOURCE)) {
    throw new Error('Ten kierowca ma tankowania z faktur — zmień je w zakładce „Formularze”.');
  }
  const amount = parseAmount(raw, fuelType === 'lpg' ? 'Tankowanie LPG' : 'Tankowanie PB');
  card.fuel = card.fuel.filter((item) => !(item.workerId === driver.id && item.source === SOURCE && item.fuelType === fuelType));
  if (amount) {
    card.fuel.push({
      id: crypto.randomUUID(), workerId: driver.id, fuelType, fuelTypeLabel: fuelType === 'lpg' ? 'LPG' : 'Benzyna',
      amount, liters: null, invoiceNumber: '', source: SOURCE,
    });
  }
  return true;
}

// ---------- sekcje ----------
function renderHeader(card) {
  const bar = el('div', 'dc-title');
  const [year, month, day] = card.workDate.split('-');
  const weekday = WEEKDAYS[new Date(`${card.workDate}T12:00:00Z`).getUTCDay()];
  bar.append(el('span', 'dc-title-point', context.locationName(card.locationId)),
    el('span', 'dc-title-day', `${weekday}, ${day}.${month}.${year}`));
  const status = card.status === 'closed' ? 'Zamknięta' : dayStarted(card) ? 'Otwarta' : 'Nierozpoczęta';
  bar.append(el('span', `dc-badge dc-badge-${card.status === 'closed' ? 'closed' : dayStarted(card) ? 'open' : 'new'}`, status));
  return bar;
}

// Zamknięty dzień: biuro otwiera od razu, punkt wysyła prośbę z powodem do akceptacji przez biuro.
function renderReopen(card) {
  const section = panel('Dzień zamknięty', 'reopen', 'dc-reopen');
  const request = card.reopenRequest;
  const office = context.isOffice?.();
  const run = async (action, reason = '') => {
    try {
      await context.reopen(action, reason);
    } catch (error) {
      context.alert('Nie udało się', error.message);
    }
  };
  if (card.closedAt) section.append(el('p', 'dc-hint', `Zamknięto: ${new Date(card.closedAt).toLocaleString('pl-PL', { hourCycle: 'h23' })}.`));
  if (request) {
    section.append(el('p', 'dc-request', `Prośba o ponowne otwarcie od ${request.requestedBy} (${new Date(request.requestedAt).toLocaleString('pl-PL', { hourCycle: 'h23' })}): ${request.reason}`));
  }
  const row = el('div', 'dc-row');
  if (office) {
    row.append(button('Otwórz dzień ponownie', 'button primary', () => {
      const reason = request ? request.reason : window.prompt('Dlaczego otwierasz dzień ponownie? (opcjonalnie)') ?? null;
      if (reason === null) return;
      void run('reopen', reason);
    }));
    if (request) row.append(button('Odrzuć prośbę', 'button secondary', () => void run('reopen-reject')));
  } else if (request) {
    row.append(el('p', 'dc-hint', 'Prośba czeka na akceptację biura (menadżer, szef).'));
  } else {
    row.append(button('Poproś o ponowne otwarcie', 'button secondary', () => {
      const reason = window.prompt('Co trzeba poprawić? Biuro zobaczy ten powód.');
      if (!reason?.trim()) return;
      void run('reopen-request', reason.trim());
    }));
  }
  section.append(row);
  return section;
}

function renderStart(card) {
  const section = panel('Start dnia', 'start', 'dc-start');
  const time = defaultTime(card);
  section.append(el('p', 'dc-hint', isToday(card)
    ? `Kucharz wybiera swoje imię. Karta dnia się utworzy, a wejście zapisze się na ${time} (zaokrąglone do 5 minut).`
    : 'To karta z innego dnia — podaj kucharza i godzinę wejścia.'));
  const row = el('div', 'dc-row');
  const cooks = employeesFor('kucharz');
  const nameField = document.createElement('input');
  nameField.type = 'text';
  nameField.placeholder = 'Imię i nazwisko kucharza';
  nameField.setAttribute('list', 'dc-cooks');
  nameField.dataset.key = 'start-name';
  nameField.disabled = closed();
  const timeField = document.createElement('input');
  timeField.type = 'text';
  timeField.inputMode = 'numeric';
  timeField.value = time;
  timeField.className = 'dc-time';
  timeField.setAttribute('aria-label', 'Godzina wejścia');
  timeField.disabled = closed();
  const go = button('Zaczynam dzień', 'button primary', () => {
    void change((target) => {
      const name = nameField.value.trim();
      if (!name) throw new Error('Wybierz albo wpisz imię kucharza.');
      const person = resolvePerson(name, 'kucharz');
      startDay(target, person, parseTimeInput(timeField.value) || time, person.employeeId ? context.scheduleFor?.(person.employeeId) : null);
    }, 'Nie rozpoczęto dnia');
  });
  nameField.addEventListener('keydown', (event) => { if (event.key === 'Enter') go.click(); });
  row.append(nameField, timeField, go);
  const quick = el('div', 'dc-chips');
  for (const cook of cooks) {
    quick.append(button(cook.name, 'dc-chip', () => {
      nameField.value = cook.name;
      go.click();
    }));
  }
  section.append(row, datalist('dc-cooks', 'kucharz'));
  if (cooks.length) section.append(quick);
  return section;
}

function renderOpening(card) {
  const section = panel('Otwarcie: kasetka, ciasto, ser', '', 'dc-opening');
  const cash = el('div', 'dc-group');
  cash.dataset.issue = 'opening-cash';
  cash.append(el('h4', '', 'Kasetka'),
    input('open-prev', showNumber(card.previousCash), (target, raw) => setField(target, 'previousCash', raw, 'Stan z wczoraj'), { label: 'Stan z wczoraj', suffix: 'zł' }),
    input('open-cash', showNumber(card.openingCash), (target, raw) => setField(target, 'openingCash', raw, 'Kasetka na otwarcie'), { label: 'Przeliczona teraz', suffix: 'zł' }));
  const difference = openingDifference(card);
  if (difference !== null) cash.append(readout('Różnica', money(difference), difference ? 'dc-bad' : 'dc-good'));
  if (card.status !== 'closed' && !card.reopenHistory?.length && (card.openingCash === null || card.openingCash === undefined || card.openingCash === '')) {
    cash.classList.add('dc-required');
    cash.append(el('p', 'dc-hint', 'Kasetka jest wymagana — po jej przeliczeniu odblokuje się reszta karty.'));
  }
  const dough = el('div', 'dc-group');
  dough.dataset.issue = 'opening-dough';
  dough.append(el('h4', '', 'Kulki ciasta'));
  for (const [size, label] of SIZES) {
    dough.append(input(`open-dough-${size}`, showNumber(card.doughStock?.start?.[size], 0),
      (target, raw) => setDoughStock(target, 'start', size, raw, `Ciasto start ${label}`), { label, inputMode: 'numeric' }));
  }
  const cheese = el('div', 'dc-group');
  cheese.dataset.issue = 'opening-cheese';
  cheese.append(el('h4', '', 'Ser'),
    input('open-cheese', showNumber(card.cheeseStart), (target, raw) => setField(target, 'cheeseStart', raw, 'Ser na początek'), { label: 'Na początek', suffix: 'kg' }));
  const body = el('div', 'dc-opening-grid');
  body.append(cash, dough, cheese);
  section.append(body);
  return section;
}

function workerRow(card, worker) {
  const row = el('div', `dc-person${worker.checkOut ? ' dc-person-out' : ''}`);
  row.dataset.issue = `worker-${worker.id}`;
  const main = el('div', 'dc-person-main');
  const name = el('div', 'dc-person-name');
  name.append(el('strong', '', worker.name));
  if (worker.switchedFrom) {
    const from = card.workers.find((item) => item.id === worker.switchedFrom);
    if (from) name.append(el('span', 'dc-tag', `wcześniej: ${roleLabel(from.role)}`));
  }
  main.append(name,
    input(`w-${worker.id}-in`, timeOf(worker.checkIn), (target, raw) => setWorkerTime(target, worker.id, 'checkIn', raw), { label: 'Od', inputMode: 'numeric' }),
    input(`w-${worker.id}-out`, timeOf(worker.checkOut), (target, raw) => setWorkerTime(target, worker.id, 'checkOut', raw), { label: 'Do', inputMode: 'numeric', placeholder: '--:--' }));
  const worked = hoursOf(worker);
  main.append(readout('Czas', worked === null ? '—' : `${formatNumber(worked)} h`),
    input(`w-${worker.id}-adv`, showNumber(worker.advance), (target, raw) => setWorkerNumber(target, worker.id, 'advance', raw, 'Zaliczka'), { label: 'Zaliczka', suffix: 'zł' }));

  const actions = el('div', 'dc-person-actions');
  if (!worker.checkOut && !closed()) {
    const roleSelect = document.createElement('select');
    roleSelect.className = 'dc-switch';
    roleSelect.setAttribute('aria-label', `Zmień stanowisko: ${worker.name}`);
    roleSelect.append(new Option('Zmień stanowisko…', ''));
    for (const [role, label] of ROLES) if (role !== worker.role) roleSelect.append(new Option(label, role));
    roleSelect.addEventListener('change', () => {
      const role = roleSelect.value;
      if (!role) return;
      const time = defaultTime(card, timeOf(worker.checkIn));
      void change((target) => { switchRole(target, worker.id, role, time); }, 'Nie zmieniono stanowiska');
    });
    actions.append(roleSelect,
      button('Koniec pracy', 'small-button', () => {
        void change((target) => { finishPerson(target, worker.id, defaultTime(card, '23:00')); }, 'Nie zapisano wyjścia');
      }, { title: 'Wpisuje godzinę wyjścia (teraz, zaokrągloną do 5 minut)' }));
  }
  if (!closed()) {
    actions.append(button('×', 'dc-remove', () => {
      if (!window.confirm(`Usunąć ${worker.name} (${roleLabel(worker.role)}) z karty? Zniknie też tankowanie i rozliczenie.`)) return;
      void change((target) => { removePerson(target, worker.id); });
    }, { title: 'Usuń z karty' }));
  }
  main.append(actions);
  row.append(main);

  if (worker.role === 'kierowca') row.append(driverDetails(card, worker));
  return row;
}

function driverDetails(card, worker) {
  const details = el('div', 'dc-driver');
  details.dataset.issue = `ledger-${worker.id}`;
  const vehicles = context.vehicles() ?? [];
  const fuel = fuelSplit(card, worker.id);
  const fuelLocked = fuel.fromForms;
  const car = el('div', 'dc-row');
  car.append(
    input(`w-${worker.id}-trips`, worker.trips ? String(worker.trips) : '', (target, raw) => setWorkerNumber(target, worker.id, 'trips', raw, 'Kursy', 0), { label: 'Kursy', inputMode: 'numeric' }),
    select(`w-${worker.id}-car`, worker.vehicleId || '', [['', '—'], ...vehicles.map((vehicle) => [vehicle.id, vehicle.registration])],
      (target, value) => { workerOf(target, worker.id).vehicleId = value; return true; }, { label: 'Auto' }),
    input(`w-${worker.id}-odo1`, showNumber(worker.odometerStart, 0), (target, raw) => setWorkerNumber(target, worker.id, 'odometerStart', raw, 'Przebieg P.', 0), { label: 'Przebieg P.', inputMode: 'numeric' }),
    input(`w-${worker.id}-odo2`, showNumber(worker.odometerEnd, 0), (target, raw) => setWorkerNumber(target, worker.id, 'odometerEnd', raw, 'Przebieg K.', 0), { label: 'Przebieg K.', inputMode: 'numeric' }),
    input(`w-${worker.id}-pb`, fuel.petrol ? showNumber(fuel.petrol) : '', (target, raw) => setFuel(target, worker.id, 'petrol', raw), { label: 'Tank. PB', suffix: 'zł', disabled: fuelLocked }),
    input(`w-${worker.id}-lpg`, fuel.lpg ? showNumber(fuel.lpg) : '', (target, raw) => setFuel(target, worker.id, 'lpg', raw), { label: 'Tank. LPG', suffix: 'zł', disabled: fuelLocked }),
  );
  const ledger = el('div', 'dc-row dc-ledger');
  for (const { key, label } of [...DRIVER_LEDGER_PLUS, ...DRIVER_LEDGER_MINUS]) {
    ledger.append(input(`w-${worker.id}-l-${key}`, showNumber(worker.ledger?.[key]), (target, raw) => setLedger(target, worker.id, key, raw, label), { label, suffix: 'zł' }));
  }
  const balance = driverBalance(worker, card);
  ledger.append(readout('Do oddania', money(balance.handOver), 'dc-strong'));
  details.append(car, ledger);
  return details;
}

function renderCrew(card) {
  const section = panel('Załoga', 'crew');
  for (const group of crewByRole(card)) {
    if (!group.workers.length) continue;
    const block = el('div', 'dc-role-group');
    block.append(el('h4', '', `${group.label} (${group.workers.length})`));
    for (const worker of group.workers) block.append(workerRow(card, worker));
    section.append(block);
  }
  if (!closed()) {
    const add = el('div', 'dc-add');
    const roleSelect = document.createElement('select');
    roleSelect.setAttribute('aria-label', 'Stanowisko');
    for (const [role, label] of ROLES) roleSelect.append(new Option(label, role));
    roleSelect.value = context.lastRole ?? 'kierowca';
    const nameField = document.createElement('input');
    nameField.type = 'text';
    nameField.placeholder = 'Imię i nazwisko';
    nameField.dataset.key = 'add-name';
    const listId = 'dc-add-people';
    const syncList = () => {
      nameField.setAttribute('list', `${listId}-${roleSelect.value}`);
      context.lastRole = roleSelect.value;
    };
    roleSelect.addEventListener('change', syncList);
    syncList();
    const timeField = document.createElement('input');
    timeField.type = 'text';
    timeField.inputMode = 'numeric';
    timeField.className = 'dc-time';
    timeField.value = defaultTime(card);
    timeField.setAttribute('aria-label', 'Godzina wejścia');
    const go = button('+ Dodaj osobę', 'button secondary', () => {
      void change((target) => {
        const person = resolvePerson(nameField.value, roleSelect.value);
        addPerson(target, person, roleSelect.value, parseTimeInput(timeField.value) || defaultTime(card),
          person.employeeId ? context.scheduleFor?.(person.employeeId) : null);
      }, 'Nie dodano osoby');
    });
    nameField.addEventListener('keydown', (event) => { if (event.key === 'Enter') go.click(); });
    add.append(roleSelect, nameField, timeField, go);
    for (const [role] of ROLES) add.append(datalist(`${listId}-${role}`, role));
    section.append(add);
  }
  return section;
}

function renderSales(card) {
  const section = panel('Sprzedaż', 'sales');
  const tableEl = el('table', 'dc-table');
  const head = el('tr');
  head.append(el('th', '', 'Kanał'));
  for (const payment of PAYMENTS) head.append(el('th', '', payment), el('th', 'dc-count', 'szt.'));
  head.append(el('th', '', 'Razem'));
  tableEl.append(head);
  let total = 0;
  for (const [channel, label] of SALES_ROWS) {
    const row = el('tr');
    row.append(el('th', '', label));
    let rowTotal = 0;
    for (const payment of PAYMENTS) {
      const value = salesCell(card, channel, payment);
      rowTotal += Number(value.amount || 0);
      const amountCell = el('td');
      amountCell.append(input(`s-${channel}-${payment}-a`, showNumber(value.amount), (target, raw) => setSales(target, channel, payment, 'amount', raw), { label: '' }));
      const countCell = el('td', 'dc-count');
      countCell.append(input(`s-${channel}-${payment}-c`, value.count ? String(value.count) : '', (target, raw) => setSales(target, channel, payment, 'count', raw), { label: '', inputMode: 'numeric' }));
      row.append(amountCell, countCell);
    }
    total += rowTotal;
    row.append(el('td', 'dc-num', rowTotal ? money(rowTotal) : ''));
    tableEl.append(row);
  }
  const foot = el('tr', 'dc-total');
  foot.append(el('th', '', 'Razem'));
  for (const payment of PAYMENTS) {
    const sum = card.sales.filter((sale) => sale.payment === payment).reduce((acc, sale) => acc + Number(sale.amount || 0), 0);
    const count = card.sales.filter((sale) => sale.payment === payment).reduce((acc, sale) => acc + Number(sale.count || 0), 0);
    foot.append(el('td', 'dc-num', money(sum)), el('td', 'dc-num dc-count', String(count)));
  }
  foot.append(el('td', 'dc-num', money(total)));
  tableEl.append(foot);
  const scroll = el('div', 'dc-scroll');
  scroll.append(tableEl);
  section.append(scroll);
  return section;
}

function renderPurchases(card) {
  const section = panel('Zakupy z kasetki', 'purchases');
  const row = el('div', 'dc-row');
  for (const [vendor, label] of PURCHASE_CELLS) {
    const value = purchaseSum(card, vendor);
    row.append(input(`p-${vendor}`, value.total ? showNumber(value.total) : '', (target, raw) => setPurchase(target, vendor, raw),
      { label, suffix: 'zł', disabled: value.fromForms }));
  }
  section.append(row);
  return section;
}

function renderDough(card) {
  const section = panel('Ciasto i ser', 'dough');
  const summary = doughSummary(card);
  const tableEl = el('table', 'dc-table dc-dough');
  const head = el('tr');
  head.append(el('th', '', ''));
  for (const [, label] of SIZES) head.append(el('th', '', label));
  tableEl.append(head);
  const batches = [...card.doughBatches];
  const rows = batches.length + (closed() ? 0 : 1);
  for (let index = 0; index < rows; index += 1) {
    const row = el('tr');
    row.append(el('th', '', `Wsad ${index + 1}`));
    for (const [size, label] of SIZES) {
      const td = el('td');
      td.append(input(`d-${index}-${size}`, batches[index] ? showNumber(batches[index][size], 0) : '',
        (target, raw) => setDough(target, index, size, raw), { label: '', inputMode: 'numeric' }));
      row.append(td);
    }
    tableEl.append(row);
  }
  const addRow = (label, values, className = '') => {
    const row = el('tr', className);
    row.append(el('th', '', label));
    for (const value of values) {
      const td = el('td', 'dc-num');
      if (value instanceof Node) td.append(value);
      else td.textContent = value;
      row.append(td);
    }
    tableEl.append(row);
  };
  addRow('Zrobione', SIZES.map(([size]) => String(summary.made[size] ?? 0)), 'dc-total');
  addRow('Pizza prac.', SIZES.map(([size, label]) => input(`d-staff-${size}`, showNumber(card.doughStock?.staff?.[size], 0),
    (target, raw) => setDoughStock(target, 'staff', size, raw, `Pizza pracownicza ${label}`), { label: '', inputMode: 'numeric' })));
  addRow('Stan koniec', SIZES.map(([size, label]) => input(`d-end-${size}`, showNumber(card.doughStock?.end?.[size], 0),
    (target, raw) => setDoughStock(target, 'end', size, raw, `Ciasto koniec ${label}`), { label: '', inputMode: 'numeric' })));
  addRow('Zeszło', SIZES.map(([size]) => (summary.used[size] === null ? '—' : String(summary.used[size]))), 'dc-total');
  const scroll = el('div', 'dc-scroll');
  scroll.append(tableEl);
  section.append(scroll, el('div', 'dc-row', ''));
  section.lastChild.append(
    readout('Ser na początek', card.cheeseStart == null || card.cheeseStart === '' ? '—' : `${formatNumber(card.cheeseStart)} kg`),
    input('cheese-end', showNumber(card.cheeseEnd), (target, raw) => setField(target, 'cheeseEnd', raw, 'Ser na koniec'), { label: 'Ser na koniec', suffix: 'kg' }),
  );
  return section;
}

function setOwnerCash(card, raw) {
  const amount = parseAmount(raw, 'Gotówka od szefów');
  card.ownerCash = card.ownerCash.filter((item) => item.source !== SOURCE);
  if (amount) card.ownerCash.push({ id: crypto.randomUUID(), amount, note: '', source: SOURCE });
  return true;
}

function renderClosing(card) {
  const section = panel('Zamknięcie kasetki', 'closing-cash');
  const cooks = card.workers.filter((worker) => worker.role === 'kucharz');
  const row = el('div', 'dc-row');
  const expected = virtualCash(card);
  row.append(
    input('c-taken', showNumber(card.cashTaken), (target, raw) => setField(target, 'cashTaken', raw, 'Kwota zabrana'), { label: 'Kwota zabrana', suffix: 'zł' }),
    input('c-payouts', showNumber(card.cashPayouts), (target, raw) => setField(target, 'cashPayouts', raw, 'Wypłaty'), { label: 'Wypłaty z kasetki', suffix: 'zł' }),
    input('c-owner', showNumber(card.ownerCash.filter((item) => item.source === SOURCE).reduce((sum, item) => sum + Number(item.amount || 0), 0) || null),
      (target, raw) => setOwnerCash(target, raw), { label: 'Gotówka od szefów', suffix: 'zł', disabled: card.ownerCash.some((item) => item.source !== SOURCE) }),
    readout('Stan wirtualny', expected === null ? '—' : money(expected)),
    input('c-counted', showNumber(card.countedCash), (target, raw) => setField(target, 'countedCash', raw, 'Kasetka przeliczona'), { label: 'Przeliczona', suffix: 'zł' }),
  );
  const difference = closingDifference(card);
  if (difference !== null) row.append(readout('Różnica', money(difference), difference ? 'dc-bad' : 'dc-good'));
  row.append(select('c-verified', card.cashVerifiedBy || '', [['', '—'], ...[...new Set(cooks.map((cook) => cook.name))].map((name) => [name, name])],
    (target, value) => { target.cashVerifiedBy = value; return true; }, { label: 'Potwierdza (kucharz)' }));
  section.append(row);
  return section;
}

// ---------- okienko alertów ----------
function goToIssue(key) {
  document.querySelector('[data-sheet-mode="sheet"]')?.click();
  setView('new');
  const target = document.querySelector(`#dayCard [data-issue="${CSS.escape(key)}"]`) ?? document.querySelector('#dayCard');
  if (!target) return;
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  target.classList.remove('dc-flash');
  void target.offsetWidth;
  target.classList.add('dc-flash');
  const field = target.querySelector('input:not([disabled]), select:not([disabled])');
  field?.focus({ preventScroll: true });
}

function renderIssueDock(card) {
  let dock = document.querySelector('#issueDock');
  if (!dock) {
    dock = el('aside', 'dc-dock');
    dock.id = 'issueDock';
    dock.setAttribute('aria-live', 'polite');
    document.body.append(dock);
  }
  const pointVisible = !document.querySelector('#pointView')?.classList.contains('hidden');
  const issues = card && card.status !== 'closed' ? cardIssues(card) : [];
  dock.classList.toggle('hidden', !pointVisible || !issues.length);
  if (!issues.length) {
    dock.replaceChildren();
    return;
  }
  const errors = issues.filter((issue) => issue.level === 'error').length;
  const toggle = button(`${errors ? '⚠' : 'ℹ'} ${issues.length} ${issues.length === 1 ? 'sprawa' : issues.length < 5 ? 'sprawy' : 'spraw'} na karcie`,
    `dc-dock-toggle ${errors ? 'dc-toggle-error' : 'dc-toggle-warn'}`, () => {
      context.dockOpen = !context.dockOpen;
      dock.classList.toggle('dc-dock-open', context.dockOpen);
    });
  const list = el('ul', 'dc-dock-list');
  for (const issue of issues) {
    const item = el('li', `dc-dock-item dc-dock-${issue.level}`);
    item.append(button(issue.message, 'dc-dock-link', () => goToIssue(issue.key)));
    list.append(item);
  }
  dock.classList.toggle('dc-dock-open', context.dockOpen ?? errors > 0);
  dock.replaceChildren(toggle, list);
}

// ---------- widok ----------
function storedView() {
  try {
    return localStorage.getItem(VIEW_KEY) === 'sheet' ? 'sheet' : 'new';
  } catch {
    return 'new';
  }
}

function setView(view) {
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {
    // brak pamięci przeglądarki — widok zostaje tylko do odświeżenia strony
  }
  document.querySelector('#dayCard')?.classList.toggle('hidden', view !== 'new');
  document.querySelector('#sheetGrid')?.classList.toggle('hidden', view !== 'sheet');
  const toggle = document.querySelector('#legacyViewToggle');
  if (toggle) toggle.checked = view === 'sheet';
  // „Formularze” to stary sposób wpisywania — widoczne tylko razem ze starym widokiem arkusza.
  const forms = document.querySelector('[data-sheet-mode="forms"]');
  if (forms) {
    forms.classList.toggle('hidden', view !== 'sheet');
    if (view !== 'sheet' && forms.classList.contains('active')) document.querySelector('[data-sheet-mode="sheet"]')?.click();
  }
}

export function setUpDayCard(options) {
  context = { ...options, dockOpen: undefined, lastRole: 'kierowca' };
  const toggle = document.querySelector('#legacyViewToggle');
  toggle?.addEventListener('change', () => setView(toggle.checked ? 'sheet' : 'new'));
  setView(storedView());
}

export function renderDayCard(card) {
  const root = document.querySelector('#dayCard');
  if (!root || !context) return;
  const active = document.activeElement;
  const focusKey = root.contains(active) ? active?.dataset?.key : null;
  // Tekst wpisany w trakcie zapisu innego pola przechodzi do przerysowanego pola.
  const typed = focusKey && active.value !== active.dataset.initial ? active.value : null;
  const nodes = [renderHeader(card)];
  if (card.status === 'closed') nodes.push(renderReopen(card));
  if (!dayStarted(card)) {
    nodes.push(renderStart(card));
  } else {
    nodes.push(renderOpening(card));
    const rest = el('fieldset', 'dc-rest');
    const locked = card.status !== 'closed' && !card.reopenHistory?.length && (card.openingCash === null || card.openingCash === undefined || card.openingCash === '');
    rest.disabled = locked;
    if (locked) rest.append(el('p', 'dc-locked', 'Najpierw przelicz kasetkę na otwarcie.'));
    rest.append(renderCrew(card), renderSales(card), renderPurchases(card), renderDough(card), renderClosing(card));
    nodes.push(rest);
  }
  root.replaceChildren(...nodes);
  if (focusKey) {
    const field = root.querySelector(`[data-key="${CSS.escape(focusKey)}"]`);
    if (field) {
      if (typed !== null) field.value = typed;
      field.focus({ preventScroll: true });
    }
  }
  renderIssueDock(card);
}

/** Do odświeżenia okienka po zmianie widoku (np. przejście do biura). */
export function refreshIssueDock(card) {
  if (context) renderIssueDock(card);
}

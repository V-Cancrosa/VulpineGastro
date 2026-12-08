// Sekcje Karty Dnia przeniesione z arkusza: ser i ciasto, bilans kierowców, zaliczki,
// kasetka (stan wirtualny) oraz spis stanów z listą zamówień. Wygląd jest celowo prosty —
// układ wzorowany na arkuszu zostanie dopracowany osobno.
import { formatMoney as money, formatNumber, parseLocalizedDecimal } from './format.js';
import {
  doughSummary, driverBalance, DRIVER_LEDGER_MINUS, DRIVER_LEDGER_PLUS, isOrderDay, mileage,
  ORDER_CATALOG, ORDER_VENDORS, orderList, salesTable, virtualCash,
} from './sheet-model.js';

const SIZES = [['small', 'Małe'], ['medium', 'Średnie'], ['large', 'Duże']];
const PAYMENTS = ['Gotówka', 'Karta', 'Zapłacone'];

let context = null;

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

function blank(value) {
  return value === null || value === undefined || value === '';
}

function input(name, value, { decimals = 2, integer = false, label = '' } = {}) {
  const field = document.createElement('input');
  field.type = 'text';
  field.inputMode = integer ? 'numeric' : 'decimal';
  field.name = name;
  field.autocomplete = 'off';
  field.dataset.decimals = String(integer ? 0 : decimals);
  field.value = blank(value) ? '' : formatNumber(value, integer ? 0 : decimals, !integer);
  if (label) field.setAttribute('aria-label', label);
  field.disabled = context?.card()?.status === 'closed';
  return field;
}

function readNumber(field, label) {
  const raw = field.value.trim();
  if (!raw) return null;
  const decimals = Number(field.dataset.decimals);
  const parsed = parseLocalizedDecimal(raw, decimals);
  if (parsed === null) {
    throw new Error(`${label}: ${decimals ? 'użyj przecinka jako separatora dziesiętnego, np. 12,50' : 'wpisz nieujemną liczbę całkowitą'}.`);
  }
  return parsed;
}

function table(headers) {
  const wrapper = el('div', 'sheet-table-wrap');
  const tableEl = el('table', 'sheet-table');
  const head = el('thead');
  const row = el('tr');
  for (const header of headers) row.append(el('th', '', header));
  head.append(row);
  tableEl.append(head, el('tbody'));
  wrapper.append(tableEl);
  return { wrapper, body: tableEl.tBodies[0] };
}

function addRow(body, cells, className = '') {
  const row = el('tr', className);
  for (const cell of cells) {
    const td = el('td');
    if (cell instanceof Node) td.append(cell);
    else td.textContent = cell ?? '';
    row.append(td);
  }
  body.append(row);
  return row;
}

async function save(mutate) {
  const card = context.card();
  if (!card || card.status === 'closed') return;
  try {
    mutate(card);
    await context.save();
  } catch (error) {
    context.alert('Nie udało się zapisać sekcji', error.message || 'Sprawdź dane i spróbuj ponownie.');
  }
}

// ---------- Kasetka ----------
function renderCashExtras(card) {
  const box = document.querySelector('#cashExtras');
  if (!box) return;
  box.replaceChildren();
  const virtual = virtualCash(card);
  const lines = [
    ['Stan wirtualny (wyliczony)', virtual === null ? 'wpisz stan z poprzedniego dnia' : money(virtual)],
  ];
  if (virtual !== null && !blank(card.countedCash)) {
    lines.push(['Różnica: przeliczono − wirtualny', money(Number(card.countedCash) - virtual)]);
  }
  for (const [label, value] of lines) {
    const row = el('div', 'sheet-sum');
    row.append(el('span', '', label), el('strong', '', value));
    box.append(row);
  }
}

// ---------- Ser i ciasto ----------
function renderStock(card) {
  const box = document.querySelector('#stockPanelBody');
  if (!box) return;
  box.replaceChildren();
  const cheese = el('div', 'two-col');
  const cheeseStart = input('cheeseStart', card.cheeseStart, { decimals: 2, label: 'Stan sera – początek' });
  const cheeseEnd = input('cheeseEnd', card.cheeseEnd, { decimals: 2, label: 'Stan sera – koniec' });
  for (const [text, field] of [['Stan sera – początek', cheeseStart], ['Stan sera – koniec', cheeseEnd]]) {
    const label = el('label', '', text);
    label.append(field);
    cheese.append(label);
  }
  box.append(cheese);

  const summary = doughSummary(card);
  const stock = card.doughStock ?? {};
  const { wrapper, body } = table(['Ciasto', 'Małe', 'Średnie', 'Duże']);
  const fields = {};
  for (const [part, label] of [['start', 'Stan start'], ['staff', 'Pizza prac.'], ['end', 'Stan koniec']]) {
    fields[part] = {};
    const cells = [label];
    for (const [size, sizeLabel] of SIZES) {
      fields[part][size] = input(`${part}-${size}`, stock[part]?.[size], { integer: true, label: `${label} – ${sizeLabel}` });
      cells.push(fields[part][size]);
    }
    addRow(body, cells);
  }
  addRow(body, ['Razem wsady', ...SIZES.map(([size]) => String(summary.made[size]))], 'computed');
  addRow(body, ['Zeszło', ...SIZES.map(([size]) => (summary.used[size] === null ? '—' : String(summary.used[size])))], 'computed');
  box.append(wrapper);

  const button = el('button', 'button primary', 'Zapisz ser i ciasto');
  button.type = 'button';
  button.disabled = card.status === 'closed';
  button.addEventListener('click', () => save((target) => {
    target.cheeseStart = readNumber(cheeseStart, 'Stan sera – początek');
    target.cheeseEnd = readNumber(cheeseEnd, 'Stan sera – koniec');
    const next = {};
    for (const part of Object.keys(fields)) {
      next[part] = {};
      for (const [size] of SIZES) next[part][size] = readNumber(fields[part][size], 'Stan ciasta');
    }
    target.doughStock = next;
  }));
  box.append(button);
}

// ---------- Bilans kierowców i zaliczki ----------
function renderDrivers(card) {
  const box = document.querySelector('#driversPanelBody');
  if (!box) return;
  box.replaceChildren();
  const drivers = card.workers.filter((worker) => worker.role === 'kierowca');
  const staff = card.workers.filter((worker) => worker.role !== 'kierowca');
  const fields = new Map();

  if (!drivers.length) {
    box.append(el('p', 'empty-inline', 'Brak kierowców na tej karcie.'));
  } else {
    const { wrapper, body } = table(['', ...drivers.map((driver) => driver.name)]);
    for (const driver of drivers) fields.set(driver.id, {});
    const rows = [
      ...DRIVER_LEDGER_PLUS.map(({ key, label }) => ({ key, label, ledger: true })),
      ...DRIVER_LEDGER_MINUS.map(({ key, label }) => ({ key, label, ledger: true })),
      { key: 'advance', label: 'Zaliczka' },
      { key: 'odometerStart', label: 'Przebieg P.', integer: true },
      { key: 'odometerEnd', label: 'Przebieg K.', integer: true },
    ];
    for (const { key, label, ledger, integer } of rows) {
      addRow(body, [label, ...drivers.map((driver) => {
        const value = ledger ? driver.ledger?.[key] : driver[key];
        const field = input(`${driver.id}-${key}`, value, { integer, label: `${label}: ${driver.name}` });
        fields.get(driver.id)[key] = { field, label, ledger };
        return field;
      })]);
    }
    const balances = drivers.map((driver) => driverBalance(driver, card));
    addRow(body, ['Tankowanie (z wpisów)', ...balances.map((balance) => money(balance.fuel))], 'computed');
    addRow(body, ['Kilometry', ...drivers.map((driver) => (mileage(driver) === null ? '—' : formatNumber(mileage(driver), 0)))], 'computed');
    addRow(body, ['Kursy', ...drivers.map((driver) => String(driver.trips || 0))], 'computed');
    addRow(body, ['Do oddania', ...balances.map((balance) => money(balance.handOver))], 'computed total');
    box.append(wrapper);
  }

  if (staff.length) {
    box.append(el('h4', 'sheet-subtitle', 'Zaliczki kuchni'));
    const { wrapper, body } = table(['Pracownik', 'Zaliczka (zł)']);
    for (const worker of staff) {
      const field = input(`${worker.id}-advance`, worker.advance, { label: `Zaliczka: ${worker.name}` });
      fields.set(worker.id, { advance: { field, label: 'Zaliczka' } });
      addRow(body, [worker.name, field]);
    }
    box.append(wrapper);
  }

  if (!fields.size) return;
  const button = el('button', 'button primary', 'Zapisz bilans i zaliczki');
  button.type = 'button';
  button.disabled = card.status === 'closed';
  button.addEventListener('click', () => save((target) => {
    for (const worker of target.workers) {
      const entry = fields.get(worker.id);
      if (!entry) continue;
      for (const [key, { field, label, ledger }] of Object.entries(entry)) {
        const value = readNumber(field, `${label} (${worker.name})`);
        if (ledger) worker.ledger = { ...(worker.ledger ?? {}), [key]: value };
        else worker[key] = value;
      }
      if (worker.odometerStart !== null && worker.odometerEnd !== null
          && worker.odometerStart !== undefined && worker.odometerEnd !== undefined
          && worker.odometerEnd < worker.odometerStart) {
        throw new Error(`Przebieg końcowy mniejszy niż początkowy (${worker.name}).`);
      }
    }
  }));
  box.append(button);
}

// ---------- Sprzedaż w układzie arkusza ----------
function renderSalesTable(card) {
  const box = document.querySelector('#salesSheet');
  if (!box) return;
  box.replaceChildren();
  const rows = salesTable(card);
  if (!rows.length) return;
  const { wrapper, body } = table(['Kanał', ...PAYMENTS, 'Utarg', 'Ilość']);
  const totals = { amount: {}, total: 0, orders: 0 };
  for (const row of rows) {
    addRow(body, [row.channel, ...PAYMENTS.map((payment) => (row.amount[payment] ? money(row.amount[payment]) : '')),
      money(row.total), String(row.orders || '')]);
    for (const payment of PAYMENTS) totals.amount[payment] = (totals.amount[payment] || 0) + (row.amount[payment] || 0);
    totals.total += row.total;
    totals.orders += row.orders;
  }
  addRow(body, ['Razem', ...PAYMENTS.map((payment) => money(totals.amount[payment] || 0)), money(totals.total), String(totals.orders)], 'computed total');
  box.append(wrapper);
}

// ---------- Spis stanów i zamówienia ----------
let selectedVendor = ORDER_VENDORS[0];

// Dane dostawców do zamówień telefonicznych / faksem (podane przez V_Cancrosa 2026-12-08).
const VENDOR_CONTACTS = {
  Opakowania: {
    name: 'Lema-Bis P.h.u. Leszek Adamek',
    address: 'ul. Starowiejska 5/22, 61-664 Poznań',
    phone: '61 820 77 25',
    fax: '61 820 77 25',
    hours: 'pn–pt 8:00–16:00, sob. i niedz. nieczynne',
  },
};

function vendorContact(vendor) {
  const contact = VENDOR_CONTACTS[vendor];
  if (!contact) return null;
  const box = el('div', 'vendor-contact');
  box.append(el('strong', '', contact.name), el('span', '', contact.address));
  const phone = el('a', '', `tel. ${contact.phone}`);
  phone.href = `tel:${contact.phone.replace(/\s/g, '')}`;
  box.append(phone, el('span', '', `faks ${contact.fax}`), el('span', '', contact.hours));
  return box;
}

function renderOrders(card) {
  const box = document.querySelector('#ordersPanelBody');
  if (!box) return;
  box.replaceChildren();
  const info = el('p', 'sheet-note', isOrderDay(card.workDate)
    ? 'Dziś jest dzień zamówień (poniedziałek / piątek) — uzupełnij aktualne stany.'
    : 'Zamówienia składa się w poniedziałki i piątki. Spis można uzupełnić w dowolnym dniu.');
  box.append(info);

  const tabs = el('div', 'sheet-tabs');
  for (const vendor of ORDER_VENDORS) {
    const tab = el('button', `small-button${vendor === selectedVendor ? ' active' : ''}`, vendor);
    tab.type = 'button';
    tab.addEventListener('click', () => {
      selectedVendor = vendor;
      renderOrders(context.card());
    });
    tabs.append(tab);
  }
  box.append(tabs);
  const contact = vendorContact(selectedVendor);
  if (contact) box.append(contact);

  const counts = card.stockCounts ?? {};
  const { wrapper, body } = table(['Artykuł', 'Stan MAX', 'Aktualny stan', 'Zamówić']);
  const fields = new Map();
  let category = '';
  for (const item of ORDER_CATALOG.filter((entry) => entry.vendor === selectedVendor)) {
    if (item.category !== category) {
      category = item.category;
      const head = addRow(body, [category], 'category');
      head.firstChild.colSpan = 4;
    }
    const field = input(`stock-${item.id}`, counts[item.id], { decimals: 1, label: `Aktualny stan: ${item.name}` });
    fields.set(item.id, field);
    const toOrder = blank(counts[item.id]) ? '' : String(Math.max(0, item.max - Number(counts[item.id])));
    addRow(body, [item.name.replace('|', ' ·'), String(item.max), field, toOrder]);
  }
  box.append(wrapper);

  const button = el('button', 'button primary', `Zapisz spis: ${selectedVendor}`);
  button.type = 'button';
  button.disabled = card.status === 'closed';
  button.addEventListener('click', () => save((target) => {
    const next = { ...(target.stockCounts ?? {}) };
    for (const [id, field] of fields) {
      const value = readNumber(field, ORDER_CATALOG.find((item) => item.id === id).name);
      if (value === null) delete next[id];
      else next[id] = value;
    }
    target.stockCounts = next;
  }));
  box.append(button);

  const toOrder = orderList(card, { vendor: selectedVendor }).filter((item) => item.toOrder > 0);
  if (toOrder.length) {
    box.append(el('h4', 'sheet-subtitle', `Do zamówienia — ${selectedVendor}`));
    const list = el('ul', 'sheet-order-list');
    for (const item of toOrder) list.append(el('li', '', `${item.name.replace('|', ' ·')}: ${item.toOrder}`));
    box.append(list);
    // Gotowy tekst zamówienia do wklejenia (SMS, e-mail, wydruk na faks) albo do podyktowania.
    const copy = el('button', 'button secondary', 'Kopiuj treść zamówienia');
    copy.type = 'button';
    copy.addEventListener('click', async () => {
      const [year, month, day] = card.workDate.split('-');
      const text = [`Zamówienie StarPizza — ${context.locationName?.(card.locationId) ?? card.locationId}, ${day}.${month}.${year}`,
        ...toOrder.map((item) => `- ${item.name.replace('|', ' ·')}: ${item.toOrder}`)].join('\n');
      try {
        await navigator.clipboard.writeText(text);
        copy.textContent = 'Skopiowano';
      } catch {
        window.prompt('Skopiuj treść zamówienia:', text);
      }
    });
    box.append(copy);
  }
}

export function setUpSheetSections(options) {
  context = options;
}

export function renderSheetSections(card) {
  if (!context || !card) return;
  renderCashExtras(card);
  renderStock(card);
  renderDrivers(card);
  renderSalesTable(card);
  renderOrders(card);
}

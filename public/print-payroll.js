// Wydruki wypłat, osobno dla każdego punktu:
// - lista zbiorcza (biuro): każdy wiersz = dzień pracy osoby, obok krótka lista „imię – wypłata”,
//   sortowane od najwyższej wypłaty; A4 poziomo albo rolka POS 80 mm;
// - kwitki (punkt i biuro): karteczki wielkości wizytówki, 12 na A4 do wycięcia, albo osobno na rolce POS.
// Drukuje przez okno drukowania przeglądarki, czyli przez sterownik drukarki zainstalowany w systemie.
import { formatMoney as money, formatNumber } from './format.js';

const ROLE_LABELS = { kucharz: 'Kucharz', pomoc: 'Pomoc kuchenna', kierowca: 'Kierowca' };
const ROLE_SHORT = { kucharz: 'Kuch.', pomoc: 'Pomoc', kierowca: 'Kier.' };
const SLIPS_PER_A4 = 12;

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '' && text !== null && text !== undefined) node.textContent = text;
  return node;
}

function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function shortDate(date) {
  const [year, month, day] = date.split('-');
  return `${day}.${month}.${year}`;
}

function addDays(date, days) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function dayMonth(date) {
  return shortDate(date).slice(0, 5);
}

function weekday(date) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('pl-PL', { weekday: 'short' }).replace('.', '');
}

function timeOf(value) {
  if (!value) return '';
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)) return raw.slice(11, 16);
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

function fullWeekday(date) {
  const name = new Date(`${date}T12:00:00`).toLocaleDateString('pl-PL', { weekday: 'long' });
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function dashDate(date) {
  const [year, month, day] = date.split('-');
  return `${day}-${month}-${year}`;
}

// 6,25 h → „6 h 15 min”
function hoursMinutes(hours) {
  const minutes = Math.round(hours * 60);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

function roleLabel(role) {
  return ROLE_LABELS[role] ?? role;
}

// Osoba = pracownik z katalogu albo to samo imię i nazwisko — także gdy w tygodniu zmienia stanowisko.
export function employeeKey(worker) {
  return worker.employeeId?.trim() || worker.name.trim().toLocaleLowerCase('pl-PL');
}

/**
 * Zestawienie tygodnia z kart: jeden wiersz na osobę z listą dni (punkt, stanowisko, godziny, stawka,
 * kwota, zaliczka). payFor to ta sama funkcja stawek co w rozliczeniu menadżera.
 * Wynik posortowany od najwyższej kwoty do wypłaty.
 */
export function payrollRows(cards, payFor) {
  const rows = new Map();
  for (const card of cards) {
    for (const worker of card.workers ?? []) {
      const key = employeeKey(worker);
      const pay = payFor(worker, card);
      const row = rows.get(key) ?? { key, name: worker.name, roles: [], days: [], hours: 0, amount: 0, advances: 0 };
      if (!row.roles.includes(worker.role)) row.roles.push(worker.role);
      const advance = Number(worker.advance || 0);
      row.days.push({
        date: card.workDate,
        locationId: card.locationId,
        role: worker.role,
        from: timeOf(worker.checkIn),
        to: timeOf(worker.checkOut),
        hours: round2(pay.hours),
        rate: pay.rate,
        bonus: Number(pay.bonus || 0),
        condition: pay.condition || '',
        amount: round2(pay.amount),
        advance,
        toPay: round2(pay.amount - advance),
      });
      row.hours = round2(row.hours + pay.hours);
      row.amount = round2(row.amount + pay.amount);
      row.advances = round2(row.advances + advance);
      rows.set(key, row);
    }
  }
  for (const row of rows.values()) {
    row.days.sort((a, b) => a.date.localeCompare(b.date));
    row.toPay = round2(row.amount - row.advances);
    row.role = row.roles.join(' / ');
  }
  return [...rows.values()].sort((a, b) => b.toPay - a.toPay || a.name.localeCompare(b.name, 'pl'));
}

/** Karty pogrupowane po punktach, w kolejności listy punktów. */
export function payrollByPoint(cards, payFor, locations) {
  return locations
    .map((location) => ({ location, rows: payrollRows(cards.filter((card) => card.locationId === location.id), payFor) }))
    .filter((group) => group.rows.length);
}

function weekLabel(info) {
  return `${shortDate(info.weekStart)} – ${shortDate(info.weekEnd)}`;
}

function approvalLabel(info) {
  if (!info.approval) return 'Rozliczenie niezatwierdzone — wydruk kontrolny';
  const when = new Date(info.approval.approvedAt).toLocaleDateString('pl-PL');
  return info.approval.isCurrent
    ? `Zatwierdził(a): ${info.approval.managerName}, ${when}`
    : `Zatwierdzono ${when}, ale dane się zmieniły — wydruk kontrolny`;
}

function printedAt() {
  return `Wydrukowano: ${new Date().toLocaleString('pl-PL', { hourCycle: 'h23' })}`;
}

function table(headers, className = '') {
  const tableEl = el('table', `pp-table ${className}`.trim());
  const head = el('thead');
  const row = el('tr');
  for (const header of headers) row.append(el('th', '', header));
  head.append(row);
  tableEl.append(head, el('tbody'), el('tfoot'));
  return tableEl;
}

function addRow(section, cells, className = '') {
  const row = el('tr', className);
  for (const value of cells) row.append(el('td', '', value));
  section.append(row);
  return row;
}

function sum(rows, key) {
  return round2(rows.reduce((total, row) => total + row[key], 0));
}

// ---------- lista zbiorcza punktu ----------
function listA4(group, info) {
  const page = el('section', 'pp-doc pp-list');
  const header = el('header', 'pp-header');
  header.append(el('h1', 'pp-title', `Lista zbiorcza wypłat — ${group.location.name}`),
    el('div', 'pp-info', `Tydzień ${weekLabel(info)} · ${approvalLabel(info)}`));
  page.append(header);

  const layout = el('div', 'pp-list-layout');
  const detail = table(['Lp.', 'Imię i nazwisko', 'Rola', 'Dzień', 'Data', 'Czas pracy', 'Godziny', 'Stawka',
    'Dodatek', 'Zarobek', 'Zaliczki', 'Do wypłaty'], 'pp-list-days');
  let number = 0;
  group.rows.forEach((row, rowIndex) => {
    row.days.forEach((day, dayIndex) => {
      number += 1;
      const tr = addRow(detail.tBodies[0], [String(number), dayIndex === 0 ? row.name : '', roleLabel(day.role),
        fullWeekday(day.date), dashDate(day.date), hoursMinutes(day.hours), formatNumber(day.hours),
        `${formatNumber(day.rate)} zł/h`, day.condition, money(day.amount),
        day.advance ? money(day.advance) : '', money(day.toPay)]);
      if (day.bonus) tr.cells[8].classList.add('pp-bonus-on');
      if (dayIndex === 0 && rowIndex > 0) tr.classList.add('pp-person-start');
    });
  });
  const totalHours = sum(group.rows, 'hours');
  addRow(detail.tFoot, ['', 'Razem', '', '', '', hoursMinutes(totalHours), formatNumber(totalHours), '', '', money(sum(group.rows, 'amount')),
    money(sum(group.rows, 'advances')), money(sum(group.rows, 'toPay'))], 'pp-total');

  const short = table(['Imię i nazwisko', 'Wypłata'], 'pp-list-short');
  for (const row of group.rows) addRow(short.tBodies[0], [row.name, money(row.toPay)]);
  addRow(short.tFoot, ['Razem', money(sum(group.rows, 'toPay'))], 'pp-total');

  layout.append(detail, short);
  page.append(layout, el('div', 'pp-printed', printedAt()));
  return page;
}

function listPos(group, info) {
  const page = el('section', 'pp-doc pp-list');
  const header = el('header', 'pp-header');
  header.append(el('h1', 'pp-title', `Lista zbiorcza — ${group.location.name}`),
    el('div', 'pp-info', `Tydzień ${weekLabel(info)}`), el('div', 'pp-info', approvalLabel(info)));
  page.append(header);
  for (const row of group.rows) {
    const item = el('div', 'pp-pos-item');
    const title = el('div', 'pp-pos-line pp-pos-name');
    title.append(el('span', '', row.name), el('span', '', money(row.toPay)));
    item.append(title);
    for (const day of row.days) {
      const line = el('div', 'pp-pos-line pp-pos-day');
      line.append(el('span', '', `${fullWeekday(day.date)} ${dashDate(day.date)} ${ROLE_SHORT[day.role] ?? ''}`),
        el('span', '', money(day.amount)));
      const detailLine = el('div', 'pp-pos-line pp-pos-detail');
      detailLine.append(el('span', '', `${hoursMinutes(day.hours)} (${formatNumber(day.hours)} h) × ${formatNumber(day.rate)} zł/h`),
        el('span', '', day.advance ? `zal. −${formatNumber(day.advance)}` : ''));
      item.append(line, detailLine);
      if (day.condition) item.append(el('div', 'pp-pos-cond', day.condition));
    }
    page.append(item);
  }
  const total = el('div', 'pp-pos-sum');
  for (const [label, value] of [['Godzin', formatNumber(sum(group.rows, 'hours'))], ['Zarobek', money(sum(group.rows, 'amount'))],
    ['Zaliczki', money(sum(group.rows, 'advances'))], ['DO WYPŁATY', money(sum(group.rows, 'toPay'))]]) {
    const line = el('div', 'pp-pos-line');
    line.append(el('span', '', label), el('span', '', value));
    total.append(line);
  }
  page.append(total, el('div', 'pp-printed', printedAt()));
  return page;
}

// ---------- kwitek wielkości wizytówki ----------
function slip(row, location, info) {
  const card = el('section', 'pp-slip');
  const top = el('div', 'pp-slip-top');
  top.append(el('strong', 'pp-slip-name', row.name), el('span', '', `${location.name} · ${dayMonth(info.weekStart)}–${dayMonth(info.weekEnd)}`));
  card.append(top);
  const mixedRoles = row.roles.length > 1;
  card.append(el('div', 'pp-slip-role', mixedRoles ? row.roles.map(roleLabel).join(' / ') : roleLabel(row.roles[0])));

  const days = el('table', 'pp-slip-days');
  const head = el('tr');
  const hours = el('tr');
  const amounts = el('tr');
  head.append(el('th', '', ''));
  hours.append(el('th', '', 'h'));
  amounts.append(el('th', '', 'zł'));
  // Zawsze 7 kolumn (pn–nd), żeby każdy kwitek wyglądał tak samo; dzień wolny zostaje pusty.
  const week = Array.from({ length: 7 }, (_, index) => addDays(info.weekStart, index));
  const byDate = new Map();
  for (const day of row.days) {
    const entry = byDate.get(day.date) ?? { hours: 0, amount: 0, advance: 0, roles: [] };
    entry.hours += day.hours;
    entry.amount += day.amount;
    entry.advance += day.advance;
    if (!entry.roles.includes(day.role)) entry.roles.push(day.role);
    byDate.set(day.date, entry);
  }
  for (const date of week) {
    const entry = byDate.get(date);
    const roleMark = mixedRoles && entry ? ` ${entry.roles.map((role) => ROLE_SHORT[role]?.[0] ?? '').join('')}` : '';
    head.append(el('th', entry ? '' : 'pp-off', `${weekday(date)}${roleMark}`));
    hours.append(el('td', '', entry ? formatNumber(entry.hours) : ''));
    amounts.append(el('td', '', entry ? formatNumber(entry.amount) : ''));
  }
  days.append(head, hours, amounts);
  if (row.advances) {
    // Zaliczka w dniu, w którym została pobrana.
    const advances = el('tr', 'pp-slip-adv');
    advances.append(el('th', '', 'zal.'));
    for (const date of week) {
      const advance = byDate.get(date)?.advance;
      advances.append(el('td', '', advance ? `−${formatNumber(advance)}` : ''));
    }
    days.append(advances);
  }
  card.append(days);

  const total = el('div', 'pp-slip-total');
  const parts = [`${formatNumber(row.hours)} h`, `zarobek ${money(row.amount)}`];
  if (row.advances) parts.push(`zaliczki −${money(row.advances)}`);
  total.append(el('span', 'pp-slip-parts', parts.join(' · ')));
  const pay = el('div', 'pp-slip-pay');
  pay.append(el('span', '', 'Do wypłaty'), el('strong', '', money(row.toPay)));
  card.append(total, pay);
  if (!info.approval?.isCurrent) card.append(el('div', 'pp-slip-note', 'wydruk kontrolny — tygodniówka niezatwierdzona'));
  return card;
}

function slipsA4(groups, info) {
  const slips = groups.flatMap((group) => group.rows.map((row) => slip(row, group.location, info)));
  const pages = [];
  for (let index = 0; index < slips.length; index += SLIPS_PER_A4) {
    const page = el('section', 'pp-doc pp-slip-sheet');
    page.append(...slips.slice(index, index + SLIPS_PER_A4));
    pages.push(page);
  }
  return pages;
}

function slipsPos(groups, info) {
  return groups.flatMap((group) => group.rows.map((row) => {
    const page = el('section', 'pp-doc pp-slip-roll');
    page.append(slip(row, group.location, info));
    return page;
  }));
}

// ---------- drukowanie ----------
function ensureArea() {
  let area = document.querySelector('#printArea');
  if (!area) {
    area = el('div');
    area.id = 'printArea';
    document.body.append(area);
  }
  return area;
}

function setPageStyle(css) {
  let style = document.querySelector('#printPageStyle');
  if (!style) {
    style = el('style');
    style.id = 'printPageStyle';
    document.head.append(style);
  }
  style.textContent = css;
}

/**
 * kind: 'list' | 'slips'; format: 'a4' | 'pos'.
 * groups: wynik payrollByPoint. info: { weekStart, weekEnd, approval }
 */
export function printPayroll(kind, format, groups, info) {
  if (!groups.length) throw new Error('Brak wpisów czasu pracy w tym tygodniu.');
  const area = ensureArea();
  area.className = `pp-${format} pp-kind-${kind}`;
  let docs;
  if (kind === 'list') docs = groups.map((group) => (format === 'a4' ? listA4(group, info) : listPos(group, info)));
  else docs = format === 'a4' ? slipsA4(groups, info) : slipsPos(groups, info);
  area.replaceChildren(...docs);
  document.body.classList.add('printing-payroll');
  if (format === 'a4') {
    setPageStyle(kind === 'list'
      ? '@page { size: A4 landscape; margin: 10mm; }'
      : '@page { size: A4 portrait; margin: 6mm; }');
  } else {
    // Rolka 80 mm: wysokość strony = najdłuższy dokument, aby drukarka z obcinakiem cięła po każdym.
    const tallest = Math.max(...docs.map((doc) => doc.scrollHeight || 0), 120);
    const heightMm = Math.ceil(tallest * 25.4 / 96) + 8;
    setPageStyle(`@page { size: 80mm ${heightMm}mm; margin: 0; }`);
  }
  const cleanUp = () => {
    document.body.classList.remove('printing-payroll');
    window.removeEventListener('afterprint', cleanUp);
  };
  window.addEventListener('afterprint', cleanUp);
  window.print();
}

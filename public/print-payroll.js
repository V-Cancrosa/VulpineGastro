// Wydruki wypłat: lista zbiorcza i kwitki pracowników, na A4 albo na rolce POS 80 mm.
// Drukuje przez okno drukowania przeglądarki, więc działa z każdą drukarką zainstalowaną
// w systemie (także z termiczną drukarką paragonów na punkcie), bez dodatkowych sterowników.
import { formatMoney as money, formatNumber } from './format.js';

const ROLE_LABELS = { kucharz: 'Kucharz', pomoc: 'Pomoc kuchenna', kierowca: 'Kierowca' };
const COMPANY = 'StarPizza';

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

function weekday(date) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('pl-PL', { weekday: 'short' });
}

function timeOf(value) {
  if (!value) return '';
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)) return raw.slice(11, 16);
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

export function employeeKey(worker) {
  return worker.employeeId?.trim() || `${worker.role}:${worker.name.trim().toLocaleLowerCase('pl-PL')}`;
}

/**
 * Zestawienie tygodnia z kart: jeden wiersz na pracownika, z listą dni (punkt, godziny, stawka, kwota)
 * oraz zaliczkami pobranymi w tygodniu. payFor to ta sama funkcja stawek co w rozliczeniu menadżera.
 */
export function payrollRows(cards, payFor) {
  const rows = new Map();
  for (const card of cards) {
    for (const worker of card.workers ?? []) {
      const key = employeeKey(worker);
      const pay = payFor(worker, card);
      const row = rows.get(key) ?? { key, name: worker.name, role: worker.role, days: [], hours: 0, amount: 0, advances: 0 };
      row.days.push({
        date: card.workDate,
        locationId: card.locationId,
        from: timeOf(worker.checkIn),
        to: timeOf(worker.checkOut),
        hours: round2(pay.hours),
        rate: pay.rate,
        amount: round2(pay.amount),
        trips: worker.role === 'kierowca' ? Number(worker.trips || 0) : null,
        advance: Number(worker.advance || 0),
      });
      row.hours = round2(row.hours + pay.hours);
      row.amount = round2(row.amount + pay.amount);
      row.advances = round2(row.advances + Number(worker.advance || 0));
      rows.set(key, row);
    }
  }
  for (const row of rows.values()) {
    row.days.sort((a, b) => a.date.localeCompare(b.date) || a.locationId.localeCompare(b.locationId));
    row.toPay = round2(row.amount - row.advances);
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name, 'pl'));
}

function headerBlock(title, info) {
  const box = el('header', 'pp-header');
  box.append(el('div', 'pp-company', COMPANY), el('h1', 'pp-title', title));
  for (const line of info.filter(Boolean)) box.append(el('div', 'pp-info', line));
  return box;
}

function weekLabel(info) {
  return `Tydzień: ${shortDate(info.weekStart)} – ${shortDate(info.weekEnd)}`;
}

function approvalLabel(info) {
  if (!info.approval) return 'Rozliczenie niezatwierdzone — wydruk kontrolny';
  const when = new Date(info.approval.approvedAt).toLocaleDateString('pl-PL');
  return info.approval.isCurrent
    ? `Zatwierdził(a): ${info.approval.managerName}, ${when}`
    : `Zatwierdzono ${when}, ale dane się zmieniły — wydruk kontrolny`;
}

function footer(format) {
  const box = el('footer', 'pp-footer');
  box.append(el('div', 'pp-printed', `Wydrukowano: ${new Date().toLocaleString('pl-PL', { hourCycle: 'h23' })}`));
  if (format === 'a4') box.append(el('div', 'pp-sign', 'Podpis menadżera: ...........................................'));
  else box.append(el('div', 'pp-sign', 'Podpis: ..............................'));
  return box;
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

function payoutText(info, row) {
  const payout = info.payouts?.find((item) => (item.employeeKey ?? item.employee_key) === row.key);
  if (!payout) return '';
  const method = payout.paymentMethod ?? payout.payment_method;
  const paidAt = payout.paidAt ?? payout.paid_at;
  return `Wypłacono ${money(payout.amount)} (${method === 'gotowka' ? 'gotówka' : 'przelew'}) ${new Date(paidAt).toLocaleDateString('pl-PL')}`;
}

function buildList(rows, info, format) {
  const page = el('section', 'pp-doc pp-list');
  page.append(headerBlock('Lista zbiorcza wypłat', [weekLabel(info), info.scope, approvalLabel(info)]));
  const totals = { hours: 0, amount: 0, advances: 0, toPay: 0 };
  if (format === 'a4') {
    const tableEl = table(['Lp.', 'Imię i nazwisko', 'Rola', 'Dni', 'Godziny', 'Zarobek', 'Zaliczki', 'Do wypłaty', 'Podpis']);
    rows.forEach((row, index) => {
      addRow(tableEl.tBodies[0], [String(index + 1), row.name, ROLE_LABELS[row.role] ?? row.role, String(row.days.length),
        `${formatNumber(row.hours)} h`, money(row.amount), row.advances ? money(row.advances) : '—', money(row.toPay), '']);
    });
    for (const row of rows) for (const key of Object.keys(totals)) totals[key] += row[key];
    addRow(tableEl.tFoot, ['', 'Razem', `${rows.length} os.`, '', `${formatNumber(totals.hours)} h`, money(totals.amount),
      money(totals.advances), money(totals.toPay), ''], 'pp-total');
    page.append(tableEl);
  } else {
    for (const row of rows) {
      const item = el('div', 'pp-pos-item');
      item.append(el('div', 'pp-pos-name', `${row.name} · ${ROLE_LABELS[row.role] ?? row.role}`));
      const line = el('div', 'pp-pos-line');
      line.append(el('span', '', `${row.days.length} dni · ${formatNumber(row.hours)} h`), el('span', '', money(row.amount)));
      item.append(line);
      if (row.advances) {
        const advance = el('div', 'pp-pos-line');
        advance.append(el('span', '', 'Zaliczki'), el('span', '', `− ${money(row.advances)}`));
        item.append(advance);
      }
      const pay = el('div', 'pp-pos-line pp-strong');
      pay.append(el('span', '', 'Do wypłaty'), el('span', '', money(row.toPay)));
      item.append(pay);
      page.append(item);
      for (const key of Object.keys(totals)) totals[key] += row[key];
    }
    const sum = el('div', 'pp-pos-sum');
    for (const [label, value] of [['Osób', String(rows.length)], ['Godzin', formatNumber(totals.hours)], ['Zarobek', money(totals.amount)],
      ['Zaliczki', money(totals.advances)], ['DO WYPŁATY', money(totals.toPay)]]) {
      const line = el('div', 'pp-pos-line');
      line.append(el('span', '', label), el('span', '', value));
      sum.append(line);
    }
    page.append(sum);
  }
  if (!rows.length) page.append(el('p', 'pp-empty', 'Brak wpisów czasu pracy w tym tygodniu.'));
  page.append(footer(format));
  return [page];
}

function buildSlip(row, info, format) {
  const slip = el('section', 'pp-doc pp-slip');
  slip.append(headerBlock('Kwitek wypłaty', [weekLabel(info), approvalLabel(info)]));
  const points = [...new Set(row.days.map((day) => info.locationName(day.locationId)))];
  const who = el('div', 'pp-who');
  who.append(el('strong', '', row.name), el('span', '', ROLE_LABELS[row.role] ?? row.role));
  if (format !== 'a4' && points.length === 1) who.append(el('span', 'pp-info', `Punkt: ${points[0]}`));
  slip.append(who);
  const columns = format === 'a4'
    ? ['Dzień', 'Punkt', 'Od', 'Do', 'Godz.', 'Stawka', 'Kwota']
    : ['Dzień', 'Godz.', 'Kwota'];
  const tableEl = table(columns, 'pp-days');
  for (const day of row.days) {
    const dayLabel = `${weekday(day.date)} ${shortDate(day.date).slice(0, 5)}`;
    if (format === 'a4') {
      addRow(tableEl.tBodies[0], [dayLabel, info.locationName(day.locationId), day.from, day.to,
        formatNumber(day.hours), `${day.rate} zł/h`, money(day.amount)]);
    } else {
      addRow(tableEl.tBodies[0], [points.length > 1 ? `${dayLabel} ${info.locationName(day.locationId)}` : dayLabel,
        `${formatNumber(day.hours)}×${day.rate}`, money(day.amount)]);
    }
  }
  slip.append(tableEl);
  const sums = el('div', 'pp-sums');
  const lines = [['Godziny razem', `${formatNumber(row.hours)} h`], ['Zarobek', money(row.amount)]];
  if (row.advances) lines.push(['Zaliczki pobrane', `− ${money(row.advances)}`]);
  lines.push(['DO WYPŁATY', money(row.toPay)]);
  for (const [label, value] of lines) {
    const line = el('div', `pp-sum-line${label === 'DO WYPŁATY' ? ' pp-strong' : ''}`);
    line.append(el('span', '', label), el('span', '', value));
    sums.append(line);
  }
  const paid = payoutText(info, row);
  if (paid) sums.append(el('div', 'pp-paid', paid));
  slip.append(sums);
  const signs = el('div', 'pp-signs');
  signs.append(el('div', '', 'Wypłacił(a): ....................'), el('div', '', 'Odebrał(a): ....................'));
  slip.append(signs);
  slip.append(el('div', 'pp-printed', `Wydrukowano: ${new Date().toLocaleString('pl-PL', { hourCycle: 'h23' })}`));
  return slip;
}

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
 * info: { weekStart, weekEnd, scope, approval, payouts, locationName(id) }
 */
export function printPayroll(kind, format, rows, info) {
  const area = ensureArea();
  area.className = `pp-${format}`;
  const docs = kind === 'list' ? buildList(rows, info, format) : rows.map((row) => buildSlip(row, info, format));
  if (!docs.length) throw new Error('Brak pracowników do wydruku w tym tygodniu.');
  area.replaceChildren(...docs);
  document.body.classList.add('printing-payroll');
  if (format === 'a4') {
    setPageStyle('@page { size: A4 portrait; margin: 12mm; }');
  } else {
    // Rolka 80 mm: wysokość strony = najdłuższy dokument, aby drukarka z obcinakiem cięła po każdym kwitku.
    const tallest = Math.max(...docs.map((doc) => doc.scrollHeight || 0), 200);
    const heightMm = Math.ceil(tallest * 25.4 / 96) + 12;
    setPageStyle(`@page { size: 80mm ${heightMm}mm; margin: 0; }`);
  }
  const cleanUp = () => {
    document.body.classList.remove('printing-payroll');
    window.removeEventListener('afterprint', cleanUp);
  };
  window.addEventListener('afterprint', cleanUp);
  window.print();
}

// Generuje losowe, zamknięte Karty Dnia dla wszystkich punktów na wskazany tydzień — do sprawdzania
// wydruków wypłat i rozliczeń. Każda karta ma w treści "demo": true, więc łatwo je potem znaleźć i usunąć:
//   DELETE FROM cards WHERE json_extract(payload, '$.demo') = 1;
//
// Użycie: node scripts/demo-week.mjs <poniedziałek RRRR-MM-DD> <employees.json> > demo.sql
// employees.json: [{ id, name, role }] z tabeli employees (opcjonalnie; brakujące osoby są dopisywane imiennie).
import { readFileSync } from 'node:fs';
import { LOCATIONS, validateCard } from '../src/domain.mjs';

const [weekStart, employeesFile] = process.argv.slice(2);
if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart || '')) {
  console.error('Podaj poniedziałek tygodnia, np. 2026-11-30');
  process.exit(1);
}
const directory = employeesFile ? JSON.parse(readFileSync(employeesFile, 'utf8')) : [];

// Prosty, powtarzalny generator liczb losowych (ten sam tydzień = te same dane).
let seed = [...weekStart].reduce((sum, char) => sum * 31 + char.charCodeAt(0), 7) >>> 0;
function random() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
}
const between = (min, max) => min + Math.floor(random() * (max - min + 1));
const pick = (items) => items[Math.floor(random() * items.length)];
const money = (min, max) => Math.round((min + random() * (max - min)) * 100) / 100;
const pad = (value) => String(value).padStart(2, '0');
const id = () => crypto.randomUUID();

const EXTRA = {
  kucharz: ['Marta Wiśniewska', 'Paweł Zieliński', 'Dawid Lewandowski', 'Karolina Dąbrowska', 'Tomasz Wójcik', 'Natalia Kamińska'],
  pomoc: ['Julia Szymańska', 'Michał Woźniak', 'Wiktoria Kozłowska', 'Bartosz Jankowski', 'Zuzanna Mazurek', 'Hubert Krawczyk'],
  kierowca: ['Adrian Piątek', 'Szymon Grabowski', 'Patryk Nowakowski', 'Kamil Pawłowski', 'Igor Michalski', 'Maja Adamczyk', 'Oliwer Dudek', 'Nikola Zając'],
};
function pool(role) {
  const fromDirectory = directory.filter((employee) => employee.role === role).map((employee) => ({ employeeId: employee.id, name: employee.name }));
  return [...fromDirectory, ...EXTRA[role].map((name) => ({ employeeId: '', name }))];
}
const pools = { kucharz: pool('kucharz'), pomoc: pool('pomoc'), kierowca: pool('kierowca') };
// Stały przydział ludzi do punktów (jak w życiu), z rzadkimi zastępstwami.
function home(role, locationIndex) {
  return pools[role].filter((_, index) => index % LOCATIONS.length === locationIndex);
}

function addDays(date, days) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
function at(workDate, minutes) {
  const day = minutes >= 24 * 60 ? addDays(workDate, 1) : workDate;
  const total = minutes % (24 * 60);
  return `${day}T${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

const cards = [];
for (let dayIndex = 0; dayIndex < 7; dayIndex += 1) {
  const workDate = addDays(weekStart, dayIndex);
  const weekend = dayIndex >= 4; // piątek–niedziela: większy ruch
  const usedToday = new Set();
  LOCATIONS.forEach((location, locationIndex) => {
    const take = (role, count) => {
      const local = home(role, locationIndex).filter((person) => !usedToday.has(person.name));
      const others = pools[role].filter((person) => !usedToday.has(person.name) && !local.includes(person));
      const chosen = [];
      for (const person of [...local, ...others]) {
        if (chosen.length >= count) break;
        if (random() < 0.12 && local.includes(person)) continue; // dzień wolny
        chosen.push(person);
      }
      chosen.forEach((person) => usedToday.add(person.name));
      return chosen;
    };
    const workers = [];
    const vehicles = Array.from({ length: 8 }, (_, index) => `auto-${index + 1}`).filter((_, index) => index % 4 === locationIndex || index % 4 === (locationIndex + 1) % 4);
    for (const [role, count] of [['kucharz', weekend ? 2 : between(1, 2)], ['pomoc', weekend ? between(1, 2) : between(0, 1)], ['kierowca', weekend ? between(3, 4) : between(2, 3)]]) {
      take(role, count).forEach((person, index) => {
        const start = role === 'kierowca' ? between(16 * 60, 17 * 60 + 30) : between(13 * 60 + 30, 14 * 60 + 15);
        const end = role === 'kierowca' ? between(22 * 60, 25 * 60) : between(23 * 60, 26 * 60);
        const hours = (end - start) / 60;
        const worker = {
          id: id(), name: person.name, employeeId: person.employeeId, role,
          checkIn: at(workDate, start), checkOut: at(workDate, end),
          scheduledDate: '', scheduledStart: '', scheduleId: '',
          vehicleId: role === 'kierowca' ? (vehicles[index] || '') : '',
          trips: role === 'kierowca' ? Math.round(hours * (2 + random() * 1.8)) : 0,
          vehicleChecks: {},
        };
        if (random() < 0.1) worker.advance = pick([50, 100]);
        if (role === 'kierowca') {
          worker.odometerStart = between(80_000, 240_000);
          worker.odometerEnd = worker.odometerStart + between(60, 190);
          worker.ledger = { float: 200, cash: money(150, 650), staffFood: random() < 0.4 ? money(10, 40) : null };
        }
        workers.push(worker);
      });
    }
    const drivers = workers.filter((worker) => worker.role === 'kierowca');
    const fuel = drivers.filter(() => random() < 0.45).map((driver) => ({
      id: id(), workerId: driver.id, fuelType: 'lpg', fuelTypeLabel: 'LPG', amount: money(60, 140),
      liters: null, invoiceNumber: '', source: 'arkusz',
    }));
    const scale = weekend ? 1.5 : 1;
    const sales = [];
    for (const [channel, payments] of [['Na miejscu / wynos', ['Gotówka', 'Karta']], ['Pyszne', ['Zapłacone', 'Gotówka']],
      ['Glovo', ['Zapłacone']], ['Wolt', ['Zapłacone']], ['Bolt', ['Zapłacone']], ['E-Restaurant', ['Karta', 'Gotówka']]]) {
      for (const payment of payments) {
        if (random() < 0.15) continue;
        const count = Math.max(1, Math.round(between(3, 22) * scale));
        sales.push({ id: id(), channel, payment, amount: Math.round(count * money(48, 72) * 100) / 100, count });
      }
    }
    const previousCash = money(800, 1600);
    const doughBatches = Array.from({ length: between(3, 7) }, (_, index) => ({
      id: id(), small: between(0, 8), medium: between(4, 16), large: between(2, 10), label: `Wsad ${index + 1}`,
    }));
    const cooks = workers.filter((worker) => worker.role === 'kucharz');
    const card = {
      id: `${location.id}:${workDate}`, locationId: location.id, workDate, status: 'closed', demo: true,
      createdAt: `${workDate}T12:00:00.000Z`, closedAt: `${addDays(workDate, 1)}T01:45:00.000Z`,
      previousCash, countedCash: null, cashVerifiedBy: cooks[0]?.name || '',
      cashPayouts: null, cashTaken: random() < 0.3 ? pick([200, 300, 500]) : null,
      cheeseStart: money(4, 12), cheeseEnd: money(1, 6),
      doughStock: { start: { small: between(0, 6), medium: between(2, 10), large: between(1, 8) }, staff: { small: 0, medium: between(0, 2), large: 0 }, end: { small: between(0, 4), medium: between(0, 6), large: between(0, 4) } },
      workers, fuel, purchases: random() < 0.5 ? [{ id: id(), vendor: pick(['Biedronka', 'Kurczaki', 'Kartony']), amount: money(20, 120), buyer: '', paidFrom: 'point_cash', paidFromLabel: 'Kasa punktu', receiptNumber: '', source: 'arkusz' }] : [],
      doughBatches, sales, ownerCash: [],
      localRevision: 1, serverVersion: 1, syncState: 'synced',
    };
    const cashIn = sales.filter((sale) => sale.payment === 'Gotówka').reduce((sum, sale) => sum + sale.amount, 0);
    const out = workers.reduce((sum, worker) => sum + Number(worker.advance || 0), 0) + fuel.reduce((sum, item) => sum + item.amount, 0)
      + card.purchases.reduce((sum, item) => sum + item.amount, 0) + Number(card.cashTaken || 0);
    card.countedCash = Math.max(0, Math.round((previousCash + cashIn - out + (random() < 0.3 ? money(-15, 15) : 0)) * 100) / 100);
    const error = validateCard(card, location.id, workDate);
    if (error) throw new Error(`${location.name} ${workDate}: ${error}`);
    cards.push(card);
  });
}

const sql = (value) => `'${String(value).replace(/'/g, "''")}'`;
const updatedAt = new Date().toISOString();
for (const card of cards) {
  console.log(`INSERT OR REPLACE INTO cards (location_id, work_date, version, updated_at, payload) VALUES (${sql(card.locationId)}, ${sql(card.workDate)}, 1, ${sql(updatedAt)}, ${sql(JSON.stringify(card))});`);
}
console.error(`Wygenerowano ${cards.length} kart (${weekStart} – ${addDays(weekStart, 6)}).`);

// Logika nowej Karty Dnia (bez DOM, więc da się ją testować w Node):
// start dnia przez kucharza, załoga tylko obecnych, zmiana stanowiska, lista problemów do okienka alertów.
import {
  cashSalesTotal, driverBalance, validateSheetFields, virtualCash,
} from './sheet-model.js';

export const ROLES = [
  ['kucharz', 'Kucharz'],
  ['pomoc', 'Pomoc kuchenna'],
  ['kierowca', 'Kierowca'],
];

export function roleLabel(role) {
  return ROLES.find(([id]) => id === role)?.[1] ?? role;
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

function pad(value) {
  return String(value).padStart(2, '0');
}

export function addDays(date, days) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** Godzina zaokrąglona do najbliższych 5 minut, np. 14:02 → 14:00, 14:03 → 14:05. */
export function roundedTime(now = new Date()) {
  const minutes = Math.round((now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60) / 5) * 5;
  const total = minutes % (24 * 60);
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

// Dzień pracy trwa 14:00–02:00: godziny przed 6:00 należą do kolejnej daty kalendarzowej.
export function toDateTime(workDate, time) {
  const hour = Number(time.slice(0, 2));
  return `${hour < 6 ? addDays(workDate, 1) : workDate}T${time}`;
}

export function timeOf(value) {
  if (!value) return '';
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)) return raw.slice(11, 16);
  return '';
}

export function hoursOf(worker) {
  if (!worker?.checkIn || !worker?.checkOut) return null;
  const start = new Date(worker.checkIn);
  let end = new Date(worker.checkOut);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  if (end < start) end = new Date(end.getTime() + 86_400_000);
  return (end - start) / 3_600_000;
}

function samePerson(worker, person) {
  if (person.employeeId && worker.employeeId) return worker.employeeId === person.employeeId;
  return worker.name.trim().localeCompare(person.name.trim(), 'pl', { sensitivity: 'base' }) === 0;
}

function newEntry(card, person, role, time, schedule = null) {
  return {
    id: crypto.randomUUID(),
    name: person.name.trim(),
    employeeId: person.employeeId || '',
    role,
    checkIn: toDateTime(card.workDate, time),
    checkOut: '',
    scheduledDate: schedule?.workDate || '',
    scheduledStart: schedule?.scheduledStart || '',
    scheduleId: schedule?.id || '',
    vehicleId: role === 'kierowca' ? (schedule?.vehicleId || '') : '',
    trips: 0,
    vehicleChecks: {},
  };
}

/** Dzień jest rozpoczęty, gdy na karcie jest choć jeden kucharz. */
export function dayStarted(card) {
  return (card?.workers ?? []).some((worker) => worker.role === 'kucharz');
}

/** Osoby obecne teraz (bez godziny wyjścia), po kolei: kucharze, pomoc, kierowcy. */
export function crewByRole(card) {
  return ROLES.map(([role, label]) => ({
    role,
    label,
    workers: (card.workers ?? []).filter((worker) => worker.role === role),
  }));
}

/**
 * Dodaje osobę na stanowisko. Jedna osoba może być na danym stanowisku tylko raz
 * i nie może mieć dwóch otwartych wpisów naraz (do tego służy „zmień stanowisko”).
 */
export function addPerson(card, person, role, time, schedule = null) {
  if (!person?.name?.trim()) throw new Error('Wpisz imię i nazwisko.');
  if (!ROLES.some(([id]) => id === role)) throw new Error('Wybierz stanowisko.');
  const entries = card.workers.filter((worker) => samePerson(worker, person));
  if (entries.some((worker) => worker.role === role)) {
    throw new Error(`${person.name.trim()} jest już na stanowisku: ${roleLabel(role)}.`);
  }
  if (entries.some((worker) => !worker.checkOut)) {
    throw new Error(`${person.name.trim()} pracuje już na innym stanowisku — użyj przycisku „Zmień stanowisko”.`);
  }
  const entry = newEntry(card, person, role, time, schedule);
  card.workers.push(entry);
  return entry;
}

/** Start dnia: kucharz „loguje się” na punkcie, jego wejście = podana godzina (zaokrąglona do 5 min). */
export function startDay(card, person, time, schedule = null) {
  return addPerson(card, person, 'kucharz', time, schedule);
}

/**
 * Przeskok między stanowiskami: obecny wpis kończy się o podanej godzinie, a od tej samej godziny
 * zaczyna się nowy wpis na innym stanowisku. Wypłata liczy się osobno dla każdego wpisu.
 */
export function switchRole(card, workerId, role, time) {
  const current = card.workers.find((worker) => worker.id === workerId);
  if (!current) throw new Error('Nie znaleziono osoby na karcie.');
  if (current.role === role) throw new Error('To jest obecne stanowisko tej osoby.');
  if (current.checkOut) throw new Error(`${current.name} ma już godzinę wyjścia.`);
  const at = toDateTime(card.workDate, time);
  if (new Date(at) <= new Date(current.checkIn)) throw new Error('Zmiana stanowiska musi być po godzinie wejścia.');
  current.checkOut = at;
  const entry = newEntry(card, current, role, time);
  entry.checkIn = at;
  entry.switchedFrom = current.id;
  card.workers.push(entry);
  return entry;
}

export function finishPerson(card, workerId, time) {
  const worker = card.workers.find((item) => item.id === workerId);
  if (!worker) throw new Error('Nie znaleziono osoby na karcie.');
  worker.checkOut = toDateTime(card.workDate, time);
  return worker;
}

export function removePerson(card, workerId) {
  card.workers = card.workers.filter((worker) => worker.id !== workerId);
  card.fuel = card.fuel.filter((item) => item.workerId !== workerId);
}

/** Różnica kasetki na otwarcie: przeliczona − stan z wczoraj (null, gdy brak danych). */
export function openingDifference(card) {
  if (blank(card.openingCash) || blank(card.previousCash)) return null;
  return round2(num(card.openingCash) - num(card.previousCash));
}

/** Różnica kasetki na zamknięcie: przeliczona − stan wirtualny. */
export function closingDifference(card) {
  const expected = virtualCash(card);
  if (expected === null || blank(card.countedCash)) return null;
  return round2(num(card.countedCash) - expected);
}

/**
 * Lista problemów karty do okienka alertów. key wskazuje pole (data-issue) do przewinięcia.
 * level: 'error' (trzeba poprawić) albo 'warn' (warto uzupełnić, nie blokuje pracy).
 */
export function cardIssues(card) {
  if (!card) return [];
  const issues = [];
  const add = (key, level, message) => issues.push({ key, level, message });
  if (!dayStarted(card)) {
    add('start', 'error', 'Kucharz nie rozpoczął dnia — wybierz swoje imię na górze karty.');
    return issues;
  }
  // Dzień otwarty ponownie przez biuro nie wymaga ponownego przeliczenia kasetki na otwarcie.
  if (blank(card.openingCash) && !card.reopenHistory?.length) add('opening-cash', 'error', 'Przelicz kasetkę na otwarcie.');
  else {
    const difference = openingDifference(card);
    if (difference) add('opening-cash', 'warn', `Kasetka na otwarcie różni się od wczorajszej o ${difference > 0 ? '+' : ''}${difference.toFixed(2).replace('.', ',')} zł.`);
  }
  const start = card.doughStock?.start ?? {};
  if (['small', 'medium', 'large'].every((size) => blank(start[size]))) add('opening-dough', 'warn', 'Brak stanu kulek ciasta na otwarcie.');
  if (blank(card.cheeseStart)) add('opening-cheese', 'warn', 'Brak stanu sera na otwarcie.');

  for (const worker of card.workers) {
    if (worker.role !== 'kierowca') continue;
    if (!worker.vehicleId) add(`worker-${worker.id}`, 'warn', `${worker.name}: wybierz samochód.`);
    if (worker.checkOut && !num(worker.trips)) add(`worker-${worker.id}`, 'warn', `${worker.name}: brak liczby kursów.`);
    if (worker.checkOut && driverBalance(worker, card).plus === 0) add(`ledger-${worker.id}`, 'warn', `${worker.name}: uzupełnij rozliczenie (wydawka, gotówka).`);
  }
  const fieldsError = validateSheetFields(card);
  if (fieldsError) add('card', 'error', fieldsError);
  if (!blank(card.countedCash)) {
    const difference = closingDifference(card);
    if (difference) add('closing-cash', 'warn', `Kasetka na zamknięcie różni się od stanu wirtualnego o ${difference > 0 ? '+' : ''}${difference.toFixed(2).replace('.', ',')} zł.`);
  }
  if (card.status !== 'closed' && cashSalesTotal(card) === 0 && card.workers.every((worker) => worker.checkOut)) {
    add('sales', 'warn', 'Brak utargu gotówkowego — uzupełnij sprzedaż przed zamknięciem.');
  }
  return issues;
}

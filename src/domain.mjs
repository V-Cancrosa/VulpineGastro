import { validateSheetFields } from '../public/sheet-model.js';

export const LOCATIONS = [
  { id: 'location-1', name: 'Piątkowo' },
  { id: 'location-2', name: 'Rataje' },
  { id: 'location-3', name: 'Górki' },
  { id: 'location-4', name: 'Przeźmierowo' },
];

export const ROLES = ['kucharz', 'pomoc', 'kierowca'];

// Kolejność jak w arkuszu (Default = na miejscu / wynos). Uber i Strona WWW zostają dla zgodności.
export const SALES_CHANNELS = [
  'Na miejscu / wynos',
  'E-Restaurant',
  'Pyszne',
  'Glovo',
  'Bolt',
  'Wolt',
  'Uber',
  'Strona WWW',
];

// „Zapłacone” = opłacone online przez platformę.
export const PAYMENT_METHODS = ['Gotówka', 'Karta', 'Zapłacone'];

export const PURCHASE_VENDORS = [
  'Makro',
  'Kurczaki',
  'Biedronka',
  'Kartony',
  'Gastromax',
  'Ali-Baba',
];

export function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function dailyTurnover(card) {
  return (card.sales ?? []).reduce((sum, sale) => sum + Number(sale.amount || 0), 0);
}

export function hoursWorked(worker) {
  if (!worker.checkIn || !worker.checkOut) return 0;
  const start = new Date(worker.checkIn);
  let end = new Date(worker.checkOut);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  if (end < start) end = new Date(end.getTime() + 24 * 60 * 60 * 1000);
  return Math.max(0, (end - start) / 3_600_000);
}

export function hourlyRate(worker, turnover) {
  if (worker.role === 'kucharz') {
    return 17 + Math.max(0, Math.floor((turnover - 4000) / 500));
  }
  if (worker.role === 'pomoc') {
    return 15 + Math.max(0, Math.floor((turnover - 4000) / 1000));
  }
  if (worker.role === 'kierowca') {
    const hours = hoursWorked(worker);
    const trips = Number(worker.trips || 0);
    return 13 + (hours > 0 && trips / hours >= 3 ? 1 : 0);
  }
  return 0;
}

export function dailyPay(worker, card) {
  const hours = hoursWorked(worker);
  const rate = hourlyRate(worker, dailyTurnover(card));
  return {
    hours: roundMoney(hours),
    rate,
    amount: roundMoney(hours * rate),
  };
}

export function buildWeeklyReport(cards) {
  const workers = new Map();
  for (const card of cards) {
    for (const worker of card.workers ?? []) {
      const key = worker.employeeId?.trim()
        || `${worker.role}:${worker.name.trim().toLocaleLowerCase('pl-PL')}`;
      const pay = dailyPay(worker, card);
      const row = workers.get(key) ?? {
        employeeId: worker.employeeId || '',
        name: worker.name,
        role: worker.role,
        days: [],
        hours: 0,
        amount: 0,
      };
      row.days.push({
        workDate: card.workDate,
        locationId: card.locationId,
        hours: pay.hours,
        rate: pay.rate,
        amount: pay.amount,
      });
      row.hours = roundMoney(row.hours + pay.hours);
      row.amount = roundMoney(row.amount + pay.amount);
      workers.set(key, row);
    }
  }
  return [...workers.values()].sort((a, b) => a.name.localeCompare(b.name, 'pl'));
}

function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isNonNegativeAmount(value) {
  return Number.isFinite(value) && value >= 0;
}

export function validateCard(card, locationId, workDate) {
  if (!card || typeof card !== 'object' || Array.isArray(card)) return 'Karta musi być obiektem.';
  if (card.locationId !== locationId || card.workDate !== workDate) return 'Lokalizacja lub data karty nie zgadza się z adresem.';
  if (!LOCATIONS.some((location) => location.id === locationId)) return 'Nieznany punkt gastronomiczny.';
  if (!isValidDate(workDate)) return 'Nieprawidłowa data dnia pracy.';
  if (!['open', 'closed'].includes(card.status)) return 'Nieprawidłowy status Karty Dnia.';
  const collections = ['workers', 'fuel', 'purchases', 'doughBatches', 'sales', 'ownerCash'];
  if (collections.some((key) => !Array.isArray(card[key]))) return 'Karta zawiera nieprawidłową listę wpisów.';

  for (const worker of card.workers) {
    if (!worker || typeof worker.name !== 'string' || !worker.name.trim()) return 'Każdy pracownik musi mieć imię i nazwisko.';
    if (typeof worker.id !== 'string' || !worker.id) return 'Każdy pracownik musi mieć identyfikator wpisu.';
    if (!ROLES.includes(worker.role)) return 'Nieprawidłowa rola pracownika.';
    if (!Number.isInteger(Number(worker.trips || 0)) || Number(worker.trips || 0) < 0) return 'Liczba kursów musi być nieujemną liczbą całkowitą.';
    if (typeof worker.checkIn !== 'string' || !worker.checkIn || Number.isNaN(new Date(worker.checkIn).getTime())) {
      return 'Każdy pracownik musi mieć prawidłową godzinę wejścia.';
    }
    if (worker.checkOut && Number.isNaN(new Date(worker.checkOut).getTime())) return 'Nieprawidłowa godzina wyjścia.';
    if (worker.role === 'kierowca' && worker.vehicleId && !/^auto-[1-8]$/.test(worker.vehicleId)) return 'Nieznany samochód.';
  }

  for (const sale of card.sales) {
    if (!sale || !SALES_CHANNELS.includes(sale.channel) || !PAYMENT_METHODS.includes(sale.payment)) {
      return 'Nieprawidłowy kanał sprzedaży lub forma płatności.';
    }
    if (!isNonNegativeAmount(Number(sale.amount))) return 'Kwota sprzedaży musi być nieujemna.';
  }

  for (const fuel of card.fuel) {
    if (!fuel || !card.workers.some((worker) => worker.id === fuel.workerId && worker.role === 'kierowca')) {
      return 'Tankowanie musi być przypisane do kierowcy z tej karty.';
    }
    if (!isNonNegativeAmount(Number(fuel.amount))) return 'Kwota tankowania musi być nieujemna.';
    if (fuel.liters !== null && fuel.liters !== undefined && !isNonNegativeAmount(Number(fuel.liters))) return 'Liczba litrów musi być nieujemna.';
    if (fuel.fuelType && !['lpg', 'petrol', 'both'].includes(fuel.fuelType)) return 'Nieprawidłowy rodzaj paliwa.';
    for (const key of ['lpgAmount', 'petrolAmount', 'lpgLiters', 'petrolLiters']) {
      if (fuel[key] !== null && fuel[key] !== undefined && !isNonNegativeAmount(Number(fuel[key]))) {
        return key.endsWith('Liters') ? 'Liczba litrów paliwa musi być nieujemna.' : 'Kwota paliwa musi być nieujemna.';
      }
    }
    if (fuel.fuelType === 'both' && fuel.lpgAmount !== undefined && fuel.petrolAmount !== undefined
        && Math.abs(Number(fuel.lpgAmount) + Number(fuel.petrolAmount) - Number(fuel.amount)) > 0.01) {
      return 'Suma kwot LPG i benzyny musi zgadzać się z kwotą tankowania.';
    }
  }

  const purchaseSources = ['customer_cash', 'personal', 'point_cash', 'company_card'];
  for (const purchase of card.purchases) {
    if (!purchase || !PURCHASE_VENDORS.includes(purchase.vendor) || !purchaseSources.includes(purchase.paidFrom)) {
      return 'Nieprawidłowy dostawca lub źródło środków zakupu.';
    }
    if (!isNonNegativeAmount(Number(purchase.amount))) return 'Kwota zakupu musi być nieujemna.';
  }

  for (const batch of card.doughBatches) {
    if (!batch || ['small', 'medium', 'large'].some((key) => !Number.isInteger(Number(batch[key])) || Number(batch[key]) < 0)) {
      return 'Liczby kulek ciasta muszą być nieujemnymi liczbami całkowitymi.';
    }
  }

  for (const entry of card.ownerCash) {
    if (!entry || !isNonNegativeAmount(Number(entry.amount))) return 'Kwota gotówki od szefów musi być nieujemna.';
  }

  const sheetError = validateSheetFields(card);
  if (sheetError) return sheetError;

  for (const amount of [card.previousCash, card.countedCash]) {
    if (amount !== null && amount !== undefined && amount !== '' && !isNonNegativeAmount(Number(amount))) {
      return 'Kwota w kasetce musi być nieujemna.';
    }
  }
  if (card.status === 'closed') {
    if (!card.cashVerifiedBy?.trim() || card.countedCash === null || card.countedCash === undefined || card.countedCash === '') {
      return 'Zamknięta karta wymaga przeliczonej kasetki i osoby weryfikującej.';
    }
    if (!card.closedAt || Number.isNaN(new Date(card.closedAt).getTime())) return 'Zamknięta karta wymaga prawidłowej daty zamknięcia.';
    const verifyingCook = card.workers.some((worker) => worker.role === 'kucharz'
      && worker.name.trim().localeCompare(card.cashVerifiedBy.trim(), 'pl', { sensitivity: 'accent' }) === 0);
    if (!verifyingCook) return 'Kasetkę musi weryfikować kucharz zapisany na tej karcie.';
    if (card.workers.some((worker) => !worker.checkOut)) return 'Każdy pracownik musi mieć godzinę wyjścia przed zamknięciem.';
  }
  return null;
}

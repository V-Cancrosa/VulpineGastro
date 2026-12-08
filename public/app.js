import {
  formatDateTime,
  formatDateTimeInput,
  formatMoney as money,
  formatNumber,
  parseDateTime24,
  parseLocalizedDecimal,
  parseTime24,
} from './format.js';
import { renderSheetSections, setUpSheetSections } from './sheet-ui.js';
import { currentWorkDate, renderSheetGrid, setUpSheetGrid } from './sheet-grid.js';
import { refreshIssueDock, renderDayCard, setUpDayCard } from './day-card.js';
import { payrollByPoint, printPayroll } from './print-payroll.js';
import { applyUserRole, setUpAccounts, setUpSessionControls, showLogin, showPasswordChange } from './accounts-ui.js';
import { consumeLoginLink, setUpOfficeDrivers, setUpPointDrivers, showDriverView, showLoginNotice } from './drivers-ui.js';
import { doughSummary, driverBalance, mileage, orderList, virtualCash } from './sheet-model.js';

const LOCATIONS = [
  { id: 'location-1', name: 'Piątkowo' },
  { id: 'location-2', name: 'Rataje' },
  { id: 'location-3', name: 'Górki' },
  { id: 'location-4', name: 'Przeźmierowo' },
];
let serverConfig = {
  locations: LOCATIONS,
  vehicles: [],
  employees: [],
  managerEmail: 'vulpescancrosa@gmail.com',
  emailConfigured: false,
};
const databasePromise = openDatabase();

let activeView = 'point';
let currentCard = null;
let currentOutbox = null;
let managerCards = [];
let managerSchedules = [];
let managerNotifications = [];
let payrollApproval = null;
let managerPayouts = [];
let selectedManagerCardId = '';
let syncInFlight = new Set();
let refreshTimer = null;
let pollTimer = null;
let currentSchedules = [];
let loginLinkError = null;

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('vulpine-pizza-local', 3);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains('cards')) database.createObjectStore('cards', { keyPath: 'id' });
      if (!database.objectStoreNames.contains('outbox')) database.createObjectStore('outbox', { keyPath: 'id' });
      if (!database.objectStoreNames.contains('directory')) database.createObjectStore('directory', { keyPath: 'id' });
      if (!database.objectStoreNames.contains('schedules')) database.createObjectStore('schedules', { keyPath: 'id' });
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Zamknij pozostałe karty aplikacji i odśwież stronę, aby uaktualnić lokalną bazę.'));
  });
}

function dbGet(storeName, key) {
  return databasePromise.then((database) => new Promise((resolve, reject) => {
    const request = database.transaction(storeName, 'readonly').objectStore(storeName).get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
}

function dbGetAll(storeName) {
  return databasePromise.then((database) => new Promise((resolve, reject) => {
    const request = database.transaction(storeName, 'readonly').objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
}

function dbDelete(storeName, key) {
  return databasePromise.then((database) => new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, 'readwrite');
    transaction.objectStore(storeName).delete(key);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
  }));
}

function dbPutMany(valuesByStore) {
  return databasePromise.then((database) => new Promise((resolve, reject) => {
    const names = Object.keys(valuesByStore);
    const transaction = database.transaction(names, 'readwrite');
    for (const [storeName, value] of Object.entries(valuesByStore)) {
      if (value === null) transaction.objectStore(storeName).delete(valuesByStore.id);
      else transaction.objectStore(storeName).put(value);
    }
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
  }));
}

function dbPut(storeName, value) {
  return databasePromise.then((database) => new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, 'readwrite');
    transaction.objectStore(storeName).put(value);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
  }));
}

function dbSaveCardAndQueue(card, outbox) {
  return databasePromise.then((database) => new Promise((resolve, reject) => {
    const transaction = database.transaction(['cards', 'outbox'], 'readwrite');
    transaction.objectStore('cards').put(card);
    transaction.objectStore('outbox').put(outbox);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
  }));
}

function localDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function localDateTime(date, time) {
  return `${date}T${time}`;
}

function makeId() {
  return crypto.randomUUID();
}

function cardId(locationId, workDate) {
  return `${locationId}:${workDate}`;
}

function newCard(locationId, workDate) {
  return {
    id: cardId(locationId, workDate),
    locationId,
    workDate,
    status: 'open',
    createdAt: new Date().toISOString(),
    closedAt: null,
    previousCash: null,
    countedCash: null,
    cashVerifiedBy: '',
    workers: [],
    fuel: [],
    purchases: [],
    doughBatches: [],
    sales: [],
    ownerCash: [],
    localRevision: 0,
    serverVersion: 0,
    syncState: 'local',
  };
}

function selectedLocation() {
  return document.querySelector('#locationSelect').value;
}

function selectedWorkDate() {
  return document.querySelector('#workDateInput').value;
}

function locationName(id) {
  return serverConfig.locations.find((location) => location.id === id)?.name ?? id;
}

function vehicleName(id) {
  const vehicle = serverConfig.vehicles.find((vehicle) => vehicle.id === id);
  return vehicle ? `${id.replace('-', ' ').toUpperCase()} · ${vehicle.registration}` : id;
}

function fuelLabel(fuel) {
  return fuel.fuelTypeLabel
    || ({ lpg: 'LPG', petrol: 'Benzyna', both: 'LPG + benzyna' }[fuel.fuelType])
    || 'Nieokreślone';
}

function fuelAmounts(fuel) {
  if (fuel.fuelType !== 'both' || fuel.lpgAmount === undefined || fuel.petrolAmount === undefined) {
    return money(fuel.amount);
  }
  return `LPG ${money(fuel.lpgAmount)} · benzyna ${money(fuel.petrolAmount)}`;
}

function fuelLiters(fuel) {
  if (fuel.fuelType === 'both' && (fuel.lpgLiters !== undefined || fuel.petrolLiters !== undefined)) {
    return [
      fuel.lpgLiters !== null && fuel.lpgLiters !== undefined ? `LPG ${formatNumber(fuel.lpgLiters, 3)} l` : '',
      fuel.petrolLiters !== null && fuel.petrolLiters !== undefined ? `benzyna ${formatNumber(fuel.petrolLiters, 3)} l` : '',
    ].filter(Boolean).join(' · ');
  }
  return fuel.liters ? `${formatNumber(fuel.liters, 3)} l` : '';
}

function hoursWorked(worker) {
  if (!worker.checkIn || !worker.checkOut) return 0;
  const start = new Date(worker.checkIn);
  let end = new Date(worker.checkOut);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  if (end < start) end = new Date(end.getTime() + 24 * 60 * 60 * 1000);
  return Math.max(0, (end - start) / 3_600_000);
}

function lateMinutes(worker) {
  if (!worker.scheduledStart || !worker.checkIn) return 0;
  const actual = new Date(worker.checkIn);
  const planned = new Date(`${worker.scheduledDate || worker.checkIn.slice(0, 10)}T${worker.scheduledStart}`);
  if (Number.isNaN(actual.getTime()) || Number.isNaN(planned.getTime())) return 0;
  return Math.max(0, Math.floor((actual.getTime() - planned.getTime()) / 60_000));
}

function dailyTurnover(card) {
  return card.sales.reduce((sum, sale) => sum + Number(sale.amount || 0), 0);
}

// Stawka dnia z opisem dodatku: kierowca +1 zł/h za min. 3 kursy na godzinę pracy, pomoc +1 zł/h za każde
// pełne 1000 zł utargu ponad 4000 zł, kucharz +1 zł/h za każde pełne 500 zł ponad 4000 zł.
function payFor(worker, card) {
  const hours = hoursWorked(worker);
  const turnover = dailyTurnover(card);
  let base = 0;
  let bonus = 0;
  let condition = '';
  if (worker.role === 'kucharz' || worker.role === 'pomoc') {
    const step = worker.role === 'kucharz' ? 500 : 1000;
    base = worker.role === 'kucharz' ? 17 : 15;
    bonus = Math.max(0, Math.floor((turnover - 4000) / step));
    condition = bonus
      ? `utarg ${formatNumber(Math.round(turnover))} zł > 4000: +${bonus} zł/h`
      : `utarg ${formatNumber(Math.round(turnover))} zł — bez dodatku`;
  }
  if (worker.role === 'kierowca') {
    base = 13;
    const trips = Number(worker.trips || 0);
    const perHour = hours > 0 ? trips / hours : 0;
    bonus = hours > 0 && perHour >= 3 ? 1 : 0;
    condition = `${trips} kursów, ${formatNumber(Math.round(perHour * 100) / 100)}/h ${bonus ? '≥ 3: +1 zł/h' : '< 3 — bez dodatku'}`;
  }
  const rate = base + bonus;
  return { hours, rate, base, bonus, condition, amount: Math.round(hours * rate * 100) / 100 };
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setFormValue(form, name, value) {
  const field = form.elements.namedItem(name);
  if (field) field.value = value ?? '';
}

function getFormValue(form, name) {
  return form.elements.namedItem(name).value.trim();
}

async function responseJson(response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(
      `Serwer zwrócił nieprawidłową odpowiedź (HTTP ${response.status}). Uruchom aplikację poleceniem npm.cmd start i otwórz adres serwera.`,
    );
  }
}

function getDecimalValue(form, name, { required = false, maxFractionDigits = 2, label = 'Kwota' } = {}) {
  const input = form.elements.namedItem(name);
  const value = input.value.trim();
  if (!value) {
    if (required) throw new Error(`${label}: wpisz wartość.`);
    return null;
  }
  const parsed = parseLocalizedDecimal(value, maxFractionDigits);
  if (parsed === null) throw new Error(`${label}: użyj przecinka jako separatora dziesiętnego, np. 12,50.`);
  return parsed;
}

function bindLocalizedDecimalInputs() {
  for (const input of document.querySelectorAll('[data-amount], [data-decimal]')) {
    input.addEventListener('blur', () => {
      const maxFractionDigits = Number(input.dataset.maxDecimals || 2);
      const parsed = parseLocalizedDecimal(input.value, maxFractionDigits);
      if (parsed !== null) input.value = formatNumber(parsed, maxFractionDigits);
    });
  }
}

function setNotice(message, isError = false) {
  const notice = document.querySelector('#managerNotice');
  if (notice) {
    notice.textContent = message;
    notice.style.color = isError ? '#a33b32' : '';
  }
}

// mode: false/undefined = informacja, true = błąd do poprawienia,
// 'conflict' = konflikt synchronizacji (pokazuje przyciski wyboru wersji).
function showSyncAlert(title, message, mode = false) {
  const conflict = mode === 'conflict';
  const alert = document.querySelector('#syncAlert');
  alert.classList.remove('hidden', 'conflict');
  if (mode) alert.classList.add('conflict');
  document.querySelector('#syncAlertTitle').textContent = title;
  document.querySelector('#syncAlertMessage').textContent = message;
  document.querySelector('#conflictActions').classList.toggle('hidden', !conflict);
}

function hideSyncAlert() {
  document.querySelector('#syncAlert').classList.add('hidden');
  document.querySelector('#conflictActions').classList.add('hidden');
}

async function updateSyncStatus() {
  const queue = await dbGetAll('outbox');
  const pending = queue.length;
  const conflicts = queue.filter((item) => item.state === 'conflict').length;
  const syncText = document.querySelector('#syncText');
  if (conflicts) syncText.textContent = `${conflicts} konflikt do weryfikacji`;
  else if (pending) syncText.textContent = `${pending} karta(y) oczekuje na wysłanie`;
  else syncText.textContent = 'Wszystko zsynchronizowane';
  document.querySelector('#connectionDot').className = `dot ${navigator.onLine ? 'online' : 'offline'}`;
  document.querySelector('#connectionText').textContent = navigator.onLine ? 'Połączenie dostępne' : 'Praca offline';

  if (currentCard) {
    currentOutbox = await dbGet('outbox', currentCard.id);
    renderStatus();
  }
  if (currentOutbox?.state === 'conflict') {
    showSyncAlert(
      'Konflikt synchronizacji',
      'Karta została zmieniona na innym urządzeniu. Wybierz wersję po sprawdzeniu różnic.',
      'conflict',
    );
  } else if (conflicts) {
    showSyncAlert('Konflikt synchronizacji', 'Co najmniej jedna karta wymaga weryfikacji na stanowisku, które ją edytowało.');
  } else if (pending && !navigator.onLine) {
    showSyncAlert(
      'Dane zapisane lokalnie',
      'Karta pozostaje na tym komputerze i wyśle się po odzyskaniu połączenia. Wysyłka o 6:00 wymaga uruchomionej aplikacji i dostępu do sieci.',
    );
  } else if (!conflicts) {
    hideSyncAlert();
  }
}

function renderStatus() {
  const status = document.querySelector('#cardStatus');
  if (!currentCard) return;
  status.classList.toggle('closed', currentCard.status === 'closed');
  const stateLabel = currentOutbox?.state === 'conflict'
    ? 'Konflikt — wymaga weryfikacji'
    : currentOutbox
      ? 'Oczekuje na synchronizację'
      : currentCard.serverVersion
        ? `Zsynchronizowana · wersja ${currentCard.serverVersion}`
        : 'Zapis lokalny';
  const state = document.createElement('span');
  state.textContent = stateLabel;
  const details = document.createElement('span');
  details.textContent = currentCard.status === 'closed' ? 'Dzień zamknięty' : 'Dzień otwarty';
  status.replaceChildren(details, state);
  const closed = currentCard.status === 'closed';
  for (const form of document.querySelectorAll('#pointView form')) {
    for (const control of form.elements) control.disabled = closed;
  }
  document.querySelector('#closeDayButton').disabled = closed;
}

async function saveCurrentCard(allowClosed = false) {
  if (!currentCard || (currentCard.status === 'closed' && !allowClosed)) return;
  currentCard.localRevision = Number(currentCard.localRevision || 0) + 1;
  currentCard.syncState = 'pending';
  const outbox = {
    id: currentCard.id,
    card: structuredClone(currentCard),
    expectedVersion: Number(currentCard.serverVersion || 0),
    state: 'pending',
  };
  await dbSaveCardAndQueue(currentCard, outbox);
  currentOutbox = outbox;
  renderAll();
  await updateSyncStatus();
  void attemptSync(outbox.id);
}

async function attemptSync(id) {
  if (!navigator.onLine || syncInFlight.has(id)) return;
  const outbox = await dbGet('outbox', id);
  if (!outbox || outbox.state === 'conflict') return;
  syncInFlight.add(id);
  try {
    const response = await fetch(`/api/cards/${encodeURIComponent(outbox.card.locationId)}/${outbox.card.workDate}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedVersion: outbox.expectedVersion, card: outbox.card }),
    });
    const result = await responseJson(response);
    if (response.status === 409) {
      const conflicted = { ...outbox, state: 'conflict', remote: result.current };
      const local = await dbGet('cards', id);
      if (local) {
        local.syncState = 'conflict';
        await dbSaveCardAndQueue(local, conflicted);
        if (currentCard?.id === id) currentCard = local;
      } else {
        await dbPutMany({ outbox: conflicted });
      }
      currentOutbox = currentCard?.id === id ? conflicted : currentOutbox;
      await updateSyncStatus();
      return;
    }
    if (!response.ok) throw new Error(result.error || `Błąd synchronizacji (${response.status}).`);

    const database = await databasePromise;
    let retry = false;
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(['cards', 'outbox'], 'readwrite');
      const cards = transaction.objectStore('cards');
      const outboxStore = transaction.objectStore('outbox');
      const cardRequest = cards.get(id);
      const queueRequest = outboxStore.get(id);
      let cardLoaded = false;
      let queueLoaded = false;
      let localCard;
      let queueItem;
      const commit = () => {
        if (!cardLoaded || !queueLoaded) return;
        if (localCard) {
          localCard.serverVersion = result.version;
          localCard.syncState = queueItem?.card.localRevision === outbox.card.localRevision ? 'synced' : 'pending';
          cards.put(localCard);
          if (queueItem?.card.localRevision === outbox.card.localRevision) {
            outboxStore.delete(id);
          } else if (queueItem) {
            queueItem.expectedVersion = result.version;
            outboxStore.put(queueItem);
            retry = true;
          }
        }
      };
      cardRequest.onsuccess = () => {
        localCard = cardRequest.result;
        cardLoaded = true;
        commit();
      };
      queueRequest.onsuccess = () => {
        queueItem = queueRequest.result;
        queueLoaded = true;
        commit();
      };
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
    if (currentCard?.id === id) {
      currentCard.serverVersion = result.version;
      currentOutbox = await dbGet('outbox', id);
      if (currentOutbox && currentOutbox.card.localRevision === currentCard.localRevision) currentCard.syncState = 'pending';
      else currentCard.syncState = 'synced';
      renderAll();
    }
    await updateSyncStatus();
    if (retry) void attemptSync(id);
  } catch (error) {
    console.error('Synchronizacja nie powiodła się:', error);
    if (error instanceof TypeError || !navigator.onLine) {
      showSyncAlert('Brak połączenia z serwerem', 'Zmiany pozostają zapisane lokalnie; aplikacja ponowi wysyłkę automatycznie.');
    } else {
      showSyncAlert('Błąd synchronizacji', error.message || 'Nie udało się wysłać karty.');
    }
  } finally {
    syncInFlight.delete(id);
    if (currentCard?.id === id) {
      currentOutbox = await dbGet('outbox', id);
      renderStatus();
    }
  }
}

async function syncPendingCards() {
  const queue = await dbGetAll('outbox');
  for (const item of queue) {
    if (item.state === 'pending') void attemptSync(item.id);
  }
  await updateSyncStatus();
}

async function resolveConflict(useLocal) {
  if (!currentCard || !currentOutbox?.remote) return;
  const remote = currentOutbox.remote;
  if (useLocal) {
    const confirmed = window.confirm('Czy na pewno po sprawdzeniu zachować tę lokalną wersję? Nadpisze ona wersję serwera.');
    if (!confirmed) return;
    currentCard.serverVersion = remote.version;
    currentCard.syncState = 'pending';
    currentOutbox = {
      id: currentCard.id,
      card: structuredClone(currentCard),
      expectedVersion: remote.version,
      state: 'pending',
    };
    await dbSaveCardAndQueue(currentCard, currentOutbox);
    renderAll();
    void attemptSync(currentCard.id);
  } else {
    currentCard = {
      ...remote.card,
      id: remote.id,
      serverVersion: remote.version,
      syncState: 'synced',
    };
    currentOutbox = null;
    await dbPutMany({ cards: currentCard });
    await dbDelete('outbox', currentCard.id);
    renderAll();
  }
  await updateSyncStatus();
}

function isOfficeUser() {
  return ['menadzer', 'szef', 'serwis'].includes(serverConfig.user?.role);
}

// Ponowne otwarcie dnia: action = 'reopen' (biuro), 'reopen-request' (punkt), 'reopen-reject' (biuro).
async function reopenCard(locationId, workDate, action, reason = '') {
  const response = await fetch(`/api/cards/${encodeURIComponent(locationId)}/${workDate}/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  });
  const result = await responseJson(response);
  if (!response.ok) throw new Error(result.error || `Błąd serwera (${response.status}).`);
  if (currentCard?.id === result.id) {
    currentCard = { ...result.card, id: result.id, serverVersion: result.version, syncState: 'synced' };
    currentOutbox = null;
    await dbPutMany({ cards: currentCard });
    await dbDelete('outbox', currentCard.id);
    renderAll();
    await updateSyncStatus();
  }
  return result;
}

async function loadCurrentCard() {
  const locationId = selectedLocation();
  const workDate = selectedWorkDate();
  if (!locationId || !workDate) return;
  const id = cardId(locationId, workDate);
  const local = await dbGet('cards', id);
  const queued = await dbGet('outbox', id);
  let loadWarning = '';
  if (queued) {
    currentCard = local ?? queued.card;
    currentOutbox = queued;
    renderAll();
    await updateSyncStatus();
    await loadPointSchedules();
    if (queued.state === 'pending') void attemptSync(id);
    return;
  }

  try {
    const response = await fetch(`/api/cards/${encodeURIComponent(locationId)}/${workDate}`);
    if (response.ok) {
      const remote = await responseJson(response);
      currentCard = {
        ...remote.card,
        id: remote.id,
        serverVersion: remote.version,
        syncState: 'synced',
      };
      currentOutbox = null;
      await dbPutMany({ cards: currentCard });
    } else if (response.status === 404) {
      currentCard = local ?? newCard(locationId, workDate);
      currentOutbox = null;
      if (!local) {
        const previousDate = shiftDate(workDate, -1);
        const previousLocal = await dbGet('cards', cardId(locationId, previousDate));
        if (previousLocal?.countedCash !== null && previousLocal?.countedCash !== undefined) {
          currentCard.previousCash = previousLocal.countedCash;
        } else {
          const previousResponse = await fetch(`/api/cards/${encodeURIComponent(locationId)}/${previousDate}`);
          if (previousResponse.ok) {
            const previousRemote = await responseJson(previousResponse);
            if (previousRemote.card.countedCash !== null && previousRemote.card.countedCash !== undefined) {
              currentCard.previousCash = previousRemote.card.countedCash;
            }
          } else if (previousResponse.status !== 404) {
            throw new Error(`Nie udało się odczytać kasetki z ${previousDate}.`);
          }
        }
      }
    } else {
      throw new Error(`Nie udało się pobrać karty (${response.status}).`);
    }
  } catch (error) {
    if (!local) {
      currentCard = newCard(locationId, workDate);
      loadWarning = navigator.onLine
        ? `Nie udało się pobrać karty z serwera: ${error.message}`
        : 'Nowa Karta Dnia zostanie zapisana lokalnie i zsynchronizuje się po odzyskaniu połączenia.';
    } else {
      currentCard = local;
      loadWarning = navigator.onLine ? `Nie udało się odświeżyć karty: ${error.message}` : '';
    }
    currentOutbox = null;
  }
  renderAll();
  await updateSyncStatus();
  await loadPointSchedules();
  if (loadWarning) showSyncAlert(navigator.onLine ? 'Błąd pobierania Karty Dnia' : 'Praca offline', loadWarning);
}

async function loadDirectory() {
  const cached = await dbGet('directory', 'main');
  try {
    const response = await fetch('/api/config');
    const config = await responseJson(response);
    if (response.status === 401 || response.status === 403) {
      // Konto bez roli albo wylogowane: nie pokazujemy danych z poprzedniej sesji.
      await dbPutMany({ directory: { id: 'main', locations: [], vehicles: [], employees: [] } });
      throw Object.assign(new Error(config.error || 'Brak dostępu do aplikacji.'), { accessDenied: true, code: config.code });
    }
    if (!response.ok) throw new Error(config.error || `Nie udało się pobrać katalogu (${response.status}).`);
    if (!Array.isArray(config.locations) || !Array.isArray(config.vehicles) || !Array.isArray(config.employees)) {
      throw new Error('Serwer zwrócił nieprawidłowy katalog pracowników i aut.');
    }
    serverConfig = config;
    await dbPutMany({ directory: { id: 'main', ...config } });
  } catch (error) {
    if (error.accessDenied) throw error;
    console.error('Nie udało się pobrać katalogu:', error);
    if (cached) {
      serverConfig = cached;
    } else {
      serverConfig = { locations: LOCATIONS, vehicles: [], employees: [] };
      showSyncAlert(
        'Katalog niedostępny',
        'Lista pracowników i aut będzie dostępna po połączeniu z serwerem. Pracownika można tymczasowo wpisać ręcznie.',
      );
    }
  }
}

function getPointSchedule(employeeId) {
  return currentSchedules.find((schedule) => schedule.employeeId === employeeId
    && schedule.locationId === selectedLocation()
    && schedule.workDate === selectedWorkDate());
}

function updateWorkerScheduleInfo() {
  const form = document.querySelector('#workerForm');
  const info = document.querySelector('#scheduleInfo');
  if (!form || !info) return;
  const row = form.querySelector('tr:focus-within') || form.querySelector('tr[data-role="kucharz"]');
  const role = row.dataset.role;
  const employee = findRosterEmployee(row.querySelector('[data-employee-search]').value, role);
  const schedule = employee ? getPointSchedule(employee.id) : null;
  if (!schedule) {
    info.textContent = employee
      ? 'Brak wpisu w grafiku dla wybranej osoby, punktu i dnia.'
      : 'Wybierz pracownika z listy, aby sprawdzić plan wejścia i przydział auta.';
    return;
  }
  const time = row.querySelector('[name="checkIn"]').value;
  const actual = time ? new Date(`${currentCard.workDate}T${time}`) : null;
  const planned = new Date(`${schedule.workDate}T${schedule.scheduledStart}`);
  const minutesLate = actual && !Number.isNaN(actual.getTime())
    ? Math.max(0, Math.floor((actual.getTime() - planned.getTime()) / 60_000))
    : 0;
  const delay = minutesLate ? ` · spóźnienie: ${minutesLate} min` : '';
  const vehicle = schedule.registration ? ` · auto: ${schedule.registration}` : '';
  info.textContent = `Planowane wejście: ${schedule.scheduledStart}${vehicle}${delay}`;
}

function findRosterEmployee(name, role) {
  const normalized = name.trim();
  if (!normalized) return null;
  return serverConfig.employees.find((employee) => employee.role === role
    && employee.name.localeCompare(normalized, 'pl', { sensitivity: 'base' }) === 0) || null;
}

async function loadPointSchedules() {
  const from = selectedWorkDate();
  const locationId = selectedLocation();
  if (!from || !locationId) return;
  const cached = (await dbGetAll('schedules')).filter((item) => item.workDate === from && item.locationId === locationId);
  if (navigator.onLine) {
    try {
      const response = await fetch(`/api/schedules?from=${encodeURIComponent(from)}&to=${encodeURIComponent(from)}&locationId=${encodeURIComponent(locationId)}`);
      const schedules = await responseJson(response);
      if (!response.ok) throw new Error(schedules.error || `Nie udało się pobrać grafiku (${response.status}).`);
      currentSchedules = schedules;
      const currentIds = new Set(schedules.map((schedule) => schedule.id));
      for (const oldSchedule of cached) {
        if (!currentIds.has(oldSchedule.id)) await dbDelete('schedules', oldSchedule.id);
      }
      for (const schedule of schedules) await dbPut('schedules', schedule);
    } catch (error) {
      currentSchedules = cached;
      console.error('Nie udało się pobrać grafiku:', error);
    }
  } else {
    currentSchedules = cached;
  }
  updateWorkerScheduleInfo();
}

function renderCash() {
  const form = document.querySelector('#cashForm');
  setFormValue(form, 'previousCash', currentCard.previousCash === null ? '' : formatNumber(currentCard.previousCash));
  setFormValue(form, 'countedCash', currentCard.countedCash === null ? '' : formatNumber(currentCard.countedCash));
  setFormValue(form, 'cashVerifiedBy', currentCard.cashVerifiedBy);
  setFormValue(form, 'cashPayouts', currentCard.cashPayouts === null || currentCard.cashPayouts === undefined ? '' : formatNumber(currentCard.cashPayouts));
  setFormValue(form, 'cashTaken', currentCard.cashTaken === null || currentCard.cashTaken === undefined ? '' : formatNumber(currentCard.cashTaken));
}

function renderWorkers() {
  const list = document.querySelector('#workersList');
  list.replaceChildren();
  const cookOptions = document.querySelector('#cashCookOptions');
  if (cookOptions) {
    cookOptions.replaceChildren(...currentCard.workers
      .filter((worker) => worker.role === 'kucharz')
      .map((worker) => Object.assign(document.createElement('option'), { value: worker.name })));
  }
  const drivers = currentCard.workers.filter((worker) => worker.role === 'kierowca');
  const fuelSelect = document.querySelector('#fuelForm select[name="workerId"]');
  fuelSelect.replaceChildren();
  for (const driver of drivers) {
    const option = el('option', '', driver.name);
    option.value = driver.id;
    fuelSelect.append(option);
  }
  if (!drivers.length) {
    const option = el('option', '', 'Najpierw dodaj kierowcę');
    option.value = '';
    fuelSelect.append(option);
  }
  for (const worker of currentCard.workers) {
    const row = el('div', 'record');
    const main = el('div', 'record-main');
    const roleName = worker.role === 'pomoc' ? 'Pomoc kuchenna' : worker.role[0].toUpperCase() + worker.role.slice(1);
    const pay = payFor(worker, currentCard);
    main.append(
      el('div', 'record-title', `${worker.name} · ${roleName}`),
      el('div', 'record-meta', `${worker.checkIn ? new Date(worker.checkIn).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '—'}–${worker.checkOut ? new Date(worker.checkOut).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : 'w pracy'} · ${worker.vehicleId ? vehicleName(worker.vehicleId) : 'bez auta'}${worker.scheduledStart ? ` · plan ${worker.scheduledStart}${lateMinutes(worker) ? ` · spóźnienie ${lateMinutes(worker)} min` : ''}` : ''}${worker.role === 'kierowca' ? ` · ${worker.checkOut ? `${worker.trips || 0} kursów` : 'kursy do wpisania na koniec'} · kontrola: ${Object.values(worker.vehicleChecks || {}).filter(Boolean).length}/5` : ''}`),
    );
    const actions = el('div', 'record-actions');
    actions.append(el('span', 'amount', `${formatNumber(pay.hours)} h · ${pay.rate} zł/h · ${money(pay.amount)}`));
    if (currentCard.status !== 'closed') {
      const checkoutInput = document.createElement('input');
      checkoutInput.type = 'text';
      checkoutInput.inputMode = 'text';
      checkoutInput.placeholder = 'RRRR-MM-DD GG:MM';
      checkoutInput.maxLength = 16;
      checkoutInput.value = formatDateTimeInput(worker.checkOut);
      checkoutInput.setAttribute('aria-label', `Data i godzina końca pracy (format RRRR-MM-DD GG:MM): ${worker.name}`);
      const saveCheckout = el('button', 'small-button', 'Zapisz koniec');
      saveCheckout.type = 'button';
      saveCheckout.addEventListener('click', () => {
        const checkOut = parseDateTime24(checkoutInput.value);
        if (!checkOut) {
          showSyncAlert('Nieprawidłowy koniec pracy', 'Wpisz datę i godzinę w formacie 24-godzinnym RRRR-MM-DD GG:MM, np. 2026-11-19 02:00.', true);
          checkoutInput.focus();
          return;
        }
        worker.checkOut = checkOut;
        void saveCurrentCard();
      });
      actions.append(checkoutInput, saveCheckout);
    }
    if (!worker.checkOut && currentCard.status !== 'closed') {
      const checkout = el('button', 'small-button', 'Wyjście teraz');
      checkout.type = 'button';
      checkout.addEventListener('click', () => {
        const now = new Date();
        const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        worker.checkOut = localDateTime(localDateString(), time);
        void saveCurrentCard();
      });
      actions.append(checkout);
    }
    if (worker.role === 'kierowca' && worker.checkOut && currentCard.status !== 'closed') {
      const tripsButton = el('button', 'small-button', 'Wpisz kursy');
      tripsButton.type = 'button';
      tripsButton.addEventListener('click', () => {
        const value = window.prompt('Podaj łączną liczbę kursów kierowcy za ten dzień:', String(worker.trips || 0));
        if (value === null) return;
        const trips = Number(value);
        if (!Number.isInteger(trips) || trips < 0) {
          showSyncAlert('Nieprawidłowa liczba kursów', 'Wpisz nieujemną liczbę całkowitą.', true);
          return;
        }
        worker.trips = trips;
        void saveCurrentCard();
      });
      actions.append(tripsButton);
    }
    if (currentCard.status !== 'closed') {
      const removeButton = el('button', 'small-button', 'Usuń');
      removeButton.type = 'button';
      removeButton.addEventListener('click', () => {
        if (!window.confirm(`Usunąć wpis pracownika ${worker.name}? Powiązane tankowania tego pracownika również zostaną usunięte.`)) return;
        currentCard.workers = currentCard.workers.filter((item) => item.id !== worker.id);
        currentCard.fuel = currentCard.fuel.filter((item) => item.workerId !== worker.id);
        void saveCurrentCard();
      });
      actions.append(removeButton);
    }
    row.append(main, actions);
    list.append(row);
  }
  if (!currentCard.workers.length) list.append(el('p', 'empty-inline', 'Nie dodano jeszcze pracowników.'));
}

function renderRecords(elementId, records, titleFor, metaFor, onRemove) {
  const list = document.querySelector(`#${elementId}`);
  list.replaceChildren();
  if (!records.length) {
    list.append(el('p', 'empty-inline', 'Brak wpisów.'));
    return;
  }
  for (const record of records) {
    const row = el('div', 'record');
    const main = el('div', 'record-main');
    main.append(el('div', 'record-title', titleFor(record)), el('div', 'record-meta', metaFor(record)));
    const actions = el('div', 'record-actions');
    if (record.amount !== undefined) actions.append(el('span', 'amount', money(record.amount)));
    if (currentCard.status !== 'closed') {
      const remove = el('button', 'small-button', 'Usuń');
      remove.type = 'button';
      remove.addEventListener('click', () => onRemove(record.id));
      actions.append(remove);
    }
    row.append(main, actions);
    list.append(row);
  }
}

function renderAll() {
  if (!currentCard) return;
  renderStatus();
  renderCash();
  renderWorkers();
  renderSheetSections(currentCard);
  renderSheetGrid(currentCard);
  renderDayCard(currentCard);
  renderRecords('fuelList', currentCard.fuel,
    (item) => `${currentCard.workers.find((worker) => worker.id === item.workerId)?.name ?? 'Kierowca'} · ${fuelAmounts(item)} · razem ${money(item.amount)}`,
    (item) => `${fuelLiters(item) ? `${fuelLiters(item)} · ` : ''}Faktura: ${item.invoiceNumber || 'brak numeru'}`,
    (id) => removeRecord('fuel', id));
  renderRecords('purchasesList', currentCard.purchases,
    (item) => `${item.vendor} · ${money(item.amount)}`,
    (item) => `${item.buyer || 'Kupujący niepodany'} · ${item.paidFromLabel}${item.receiptNumber ? ` · dokument ${item.receiptNumber}` : ''}`,
    (id) => removeRecord('purchases', id));
  renderRecords('doughList', currentCard.doughBatches,
    (item) => `Małe ${item.small} · średnie ${item.medium} · duże ${item.large}`,
    (item) => item.label || 'Partia ciasta',
    (id) => removeRecord('doughBatches', id));
  const salesList = document.querySelector('#salesSummary');
  salesList.replaceChildren();
  if (!currentCard.sales.length) salesList.append(el('p', 'empty-inline', 'Brak wpisów sprzedaży.'));
  const groupedSales = new Map();
  for (const sale of currentCard.sales) {
    const key = `${sale.channel} · ${sale.payment}`;
    if (!groupedSales.has(key)) groupedSales.set(key, []);
    groupedSales.get(key).push(sale);
  }
  for (const [key, sales] of groupedSales) {
    const group = el('div', 'record');
    group.append(
      el('div', 'record-title', key),
      el('span', 'amount', money(sales.reduce((sum, sale) => sum + Number(sale.amount || 0), 0))),
    );
    salesList.append(group);
    for (const sale of sales) {
      const detail = el('div', 'record sales-detail');
      detail.append(
        el('div', 'record-meta', `Pozycja: ${money(sale.amount)}${sale.count ? ` · ${sale.count} zam.` : ''}`),
      );
      if (currentCard.status !== 'closed') {
        const remove = el('button', 'small-button', 'Usuń');
        remove.type = 'button';
        remove.addEventListener('click', () => void removeRecord('sales', sale.id));
        detail.append(remove);
      }
      salesList.append(detail);
    }
  }
  renderRecords('ownerCashList', currentCard.ownerCash,
    (item) => money(item.amount),
    (item) => item.note || 'Wpłata szefów',
    (id) => removeRecord('ownerCash', id));
}

async function removeRecord(collection, id) {
  currentCard[collection] = currentCard[collection].filter((record) => record.id !== id);
  await saveCurrentCard();
}

function addRecordHandler(formId, buildRecord, collection) {
  document.querySelector(`#${formId}`).addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!currentCard || currentCard.status === 'closed') return;
    try {
      const form = event.currentTarget;
      const record = buildRecord(new FormData(form), form, event);
      if (collection) currentCard[collection].push(record);
      else Object.assign(currentCard, record);
      if (formId === 'workerForm') {
        const now = new Date();
        const row = event.submitter?.closest('tr[data-role]') || document.activeElement.closest('tr[data-role]');
        if (!row) throw new Error('Nie można ustalić wiersza pracownika.');
        row.querySelector('[data-employee-search]').value = '';
        row.querySelector('[name="checkIn"]').value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        if (row.dataset.role === 'kierowca') {
          row.querySelector('[name="vehicleId"]').value = '';
          for (const input of form.querySelectorAll('.checklist input')) input.checked = false;
          form.querySelector('.driver-fields').classList.add('hidden');
        }
        updateWorkerScheduleInfo();
      } else {
        form.reset();
        if (formId === 'fuelForm') updateFuelFields();
      }
      hideSyncAlert();
      if (formId === 'doughForm') {
        form.elements.small.value = '0';
        form.elements.medium.value = '0';
        form.elements.large.value = '0';
      }
      await saveCurrentCard();
    } catch (error) {
      console.error(error);
      showSyncAlert('Nie udało się zapisać wpisu', error.message || 'Sprawdź dane i spróbuj ponownie.', true);
    }
  });
}

function setUpForms() {
  addRecordHandler('cashForm', (_data, form) => ({
    previousCash: getDecimalValue(form, 'previousCash', { label: 'Stan kasetki' }),
    countedCash: getDecimalValue(form, 'countedCash', { label: 'Przeliczona kasetka' }),
    cashVerifiedBy: getFormValue(form, 'cashVerifiedBy'),
    cashPayouts: getDecimalValue(form, 'cashPayouts', { label: 'Wypłaty z kasetki' }),
    cashTaken: getDecimalValue(form, 'cashTaken', { label: 'Kwota zabrana' }),
  }));

  addRecordHandler('workerForm', (_data, form, event) => {
    const row = event.submitter?.closest('tr[data-role]') || document.activeElement.closest('tr[data-role]');
    if (!row) throw new Error('Wybierz wiersz roli pracownika.');
    const role = row.dataset.role;
    const employee = findRosterEmployee(row.querySelector('[data-employee-search]').value, role);
    if (!employee) throw new Error('Wybierz pracownika z listy dla tej roli.');
    if (currentCard.workers.some((worker) => worker.employeeId === employee.id)) {
      throw new Error(`${employee.name} jest już wpisany(a) na tej Karcie Dnia.`);
    }
    const checkInTime = parseTime24(row.querySelector('[name="checkIn"]').value);
    if (!checkInTime) throw new Error('Wpisz godzinę wejścia w formacie 24-godzinnym GG:MM, np. 14:00.');
    const checkIn = parseDateTime24(`${currentCard.workDate} ${checkInTime}`);
    if (!checkIn) throw new Error('Wybierz prawidłową godzinę wejścia.');
    const checks = {
      tires: form.elements.checkTires.checked,
      lights: form.elements.checkLights.checked,
      brakes: form.elements.checkBrakes.checked,
      fluids: form.elements.checkFluids.checked,
      damage: form.elements.checkDamage.checked,
    };
    return {
      id: makeId(),
      name: employee.name,
      employeeId: employee.id,
      role,
      checkIn,
      checkOut: '',
      scheduledDate: getPointSchedule(employee.id)?.workDate || '',
      scheduledStart: getPointSchedule(employee.id)?.scheduledStart || '',
      scheduleId: getPointSchedule(employee.id)?.id || '',
      vehicleId: role === 'kierowca' ? row.querySelector('[name="vehicleId"]').value : '',
      trips: 0,
      vehicleChecks: role === 'kierowca' ? checks : {},
    };
  }, 'workers');

  addRecordHandler('fuelForm', (_data, form) => {
    const fuelType = getFormValue(form, 'fuelType');
    let amount;
    let liters;
    let lpgAmount = null;
    let petrolAmount = null;
    let lpgLiters = null;
    let petrolLiters = null;
    if (fuelType === 'both') {
      lpgAmount = getDecimalValue(form, 'lpgAmount', { required: true, label: 'Kwota LPG' });
      petrolAmount = getDecimalValue(form, 'petrolAmount', { required: true, label: 'Kwota benzyny' });
      lpgLiters = getDecimalValue(form, 'lpgLiters', { maxFractionDigits: 3, label: 'Litry LPG' });
      petrolLiters = getDecimalValue(form, 'petrolLiters', { maxFractionDigits: 3, label: 'Litry benzyny' });
      amount = Math.round((lpgAmount + petrolAmount) * 100) / 100;
      const enteredLiters = [lpgLiters, petrolLiters].filter((value) => value !== null);
      liters = enteredLiters.length ? enteredLiters.reduce((sum, value) => sum + value, 0) : null;
    } else {
      amount = getDecimalValue(form, 'amount', { required: true, label: 'Kwota faktury' });
      liters = getDecimalValue(form, 'liters', { maxFractionDigits: 3, label: 'Liczba litrów' });
      if (fuelType === 'lpg') {
        lpgAmount = amount;
        lpgLiters = liters;
      } else {
        petrolAmount = amount;
        petrolLiters = liters;
      }
    }
    return {
      id: makeId(),
      workerId: getFormValue(form, 'workerId'),
      amount,
      liters,
      fuelType,
      fuelTypeLabel: { lpg: 'LPG', petrol: 'Benzyna', both: 'LPG + benzyna' }[fuelType],
      lpgAmount,
      petrolAmount,
      lpgLiters,
      petrolLiters,
      invoiceNumber: getFormValue(form, 'invoiceNumber'),
    };
  }, 'fuel');

  const paidFromLabels = {
    customer_cash: 'Gotówka od klientów',
    personal: 'Prywatne środki kierowcy',
    point_cash: 'Kasa punktu',
    company_card: 'Karta firmowa',
  };
  addRecordHandler('purchaseForm', (_data, form) => ({
    id: makeId(),
    vendor: getFormValue(form, 'vendor'),
    amount: getDecimalValue(form, 'amount', { required: true, label: 'Kwota zakupu' }),
    paidFrom: getFormValue(form, 'paidFrom'),
    paidFromLabel: paidFromLabels[getFormValue(form, 'paidFrom')],
    buyer: getFormValue(form, 'buyer'),
    receiptNumber: getFormValue(form, 'receiptNumber'),
  }), 'purchases');

  addRecordHandler('doughForm', (_data, form) => ({
    id: makeId(),
    label: getFormValue(form, 'label'),
    small: Number(form.elements.small.value),
    medium: Number(form.elements.medium.value),
    large: Number(form.elements.large.value),
  }), 'doughBatches');

  addRecordHandler('salesForm', (_data, form) => ({
    id: makeId(),
    channel: getFormValue(form, 'channel'),
    payment: getFormValue(form, 'payment'),
    amount: getDecimalValue(form, 'amount', { required: true, label: 'Kwota sprzedaży' }),
    count: getDecimalValue(form, 'count', { maxFractionDigits: 0, label: 'Liczba zamówień' }) ?? 0,
  }), 'sales');

  setUpSheetSections({
    card: () => currentCard,
    locationName,
    save: () => saveCurrentCard(),
    alert: (title, message) => showSyncAlert(title, message, true),
  });

  setUpSheetGrid({
    card: () => currentCard,
    save: () => saveCurrentCard(),
    alert: (title, message) => showSyncAlert(title, message, true),
    employees: () => serverConfig.employees,
    vehicles: () => serverConfig.vehicles,
    locationName,
    scheduleFor: (employeeId) => getPointSchedule(employeeId),
  });

  setUpDayCard({
    card: () => currentCard,
    isOffice: isOfficeUser,
    reopen: (action, reason) => reopenCard(currentCard.locationId, currentCard.workDate, action, reason),
    save: () => saveCurrentCard(),
    alert: (title, message) => showSyncAlert(title, message, true),
    employees: () => serverConfig.employees,
    vehicles: () => serverConfig.vehicles,
    locationName,
    scheduleFor: (employeeId) => getPointSchedule(employeeId),
  });

  for (const button of document.querySelectorAll('[data-sheet-mode]')) {
    button.addEventListener('click', () => {
      const mode = button.dataset.sheetMode;
      for (const item of document.querySelectorAll('[data-sheet-mode]')) item.classList.toggle('active', item === button);
      for (const pane of document.querySelectorAll('[data-sheet-pane]')) pane.classList.toggle('hidden', pane.dataset.sheetPane !== mode);
    });
  }

  addRecordHandler('ownerCashForm', (_data, form) => ({
    id: makeId(),
    amount: getDecimalValue(form, 'amount', { required: true, label: 'Kwota wpłaty' }),
    note: getFormValue(form, 'note'),
  }), 'ownerCash');

  for (const row of document.querySelectorAll('#workerForm tr[data-role]')) {
    row.querySelector('[data-employee-search]').addEventListener('input', (event) => {
      const employee = findRosterEmployee(event.currentTarget.value, row.dataset.role);
      if (row.dataset.role === 'kierowca') {
        document.querySelector('#workerForm .driver-fields').classList.toggle('hidden', !event.currentTarget.value);
      }
      updateWorkerScheduleInfo();
    });
    row.querySelector('[data-employee-search]').addEventListener('change', async (event) => {
      const employee = findRosterEmployee(event.currentTarget.value, row.dataset.role);
      if (employee) {
        await loadPointSchedules();
        const schedule = getPointSchedule(employee.id);
        if (row.dataset.role === 'kierowca' && schedule?.vehicleId) row.querySelector('[name="vehicleId"]').value = schedule.vehicleId;
        updateWorkerScheduleInfo();
      }
    });
    row.querySelector('[name="checkIn"]').value = `${String(new Date().getHours()).padStart(2, '0')}:${String(new Date().getMinutes()).padStart(2, '0')}`;
  }
  document.querySelector('#fuelForm select[name="fuelType"]').addEventListener('change', updateFuelFields);
  updateFuelFields();
  bindLocalizedDecimalInputs();
}

function updateFuelFields() {
  const form = document.querySelector('#fuelForm');
  const mixed = form.elements.fuelType.value === 'both';
  document.querySelector('#singleFuelFields').classList.toggle('hidden', mixed);
  document.querySelector('#mixedFuelFields').classList.toggle('hidden', !mixed);
  for (const input of document.querySelectorAll('#singleFuelFields input')) {
    input.disabled = mixed;
    input.required = !mixed && input.name === 'amount';
  }
  for (const input of document.querySelectorAll('#mixedFuelFields input')) {
    input.disabled = !mixed;
    input.required = mixed && ['lpgAmount', 'petrolAmount'].includes(input.name);
  }
}

async function closeCurrentDay() {
  if (!currentCard || currentCard.status === 'closed') return;
  if (!currentCard.cashVerifiedBy || currentCard.countedCash === null) {
    showSyncAlert('Brak weryfikacji kasetki', 'Przed zamknięciem wpisz przeliczoną gotówkę i osobę weryfikującą.', true);
    return;
  }
  if (currentCard.workers.some((worker) => !worker.checkOut)) {
    showSyncAlert('Niepełna lista czasu pracy', 'Zapisz godzinę wyjścia każdego pracownika przed zamknięciem dnia.', true);
    return;
  }
  if (!currentCard.workers.some((worker) => worker.role === 'kucharz')) {
    showSyncAlert('Brak kucharza na zmianie', 'Dodaj kucharza do Karty Dnia przed zamknięciem.', true);
    return;
  }
  const verifyingCook = currentCard.workers.find((worker) => worker.role === 'kucharz'
    && worker.name.trim().localeCompare(currentCard.cashVerifiedBy.trim(), 'pl', { sensitivity: 'accent' }) === 0);
  if (!verifyingCook) {
    showSyncAlert('Nieprawidłowa weryfikacja kasetki', 'Osoba weryfikująca musi być kucharzem wpisanym na tej Karcie Dnia.', true);
    return;
  }
  if (!window.confirm('Zamknąć Kartę Dnia? Po zamknięciu nie będzie można jej edytować.')) return;
  currentCard.status = 'closed';
  currentCard.closedAt = new Date().toISOString();
  await saveCurrentCard(true);
}

function runPayrollPrint(kind, format, cards, info) {
  try {
    printPayroll(kind, format, payrollByPoint(cards, payFor, serverConfig.locations), info);
  } catch (error) {
    setNotice(error.message, true);
    showSyncAlert('Nie można wydrukować', error.message, true);
  }
}

async function printPointPayroll(kind, format) {
  const info = document.querySelector('#pointPayoutInfo');
  const start = document.querySelector('#pointWeekInput').value;
  const locationId = selectedLocation();
  if (!start) return;
  const end = shiftDate(start, 6);
  info.textContent = 'Pobieram karty tygodnia…';
  try {
    const response = await fetch(`/api/cards?from=${encodeURIComponent(start)}&to=${encodeURIComponent(end)}`);
    const records = await responseJson(response);
    if (!response.ok) throw new Error(records.error || `Nie udało się pobrać kart (${response.status}).`);
    const cards = records.map((record) => record.card).filter((card) => card.locationId === locationId);
    let approval = null;
    const approvalResponse = await fetch(`/api/payroll-approvals?from=${encodeURIComponent(start)}`);
    if (approvalResponse.ok) approval = (await responseJson(approvalResponse)).approval;
    info.textContent = `${locationName(locationId)}: ${cards.length} kart z tygodnia ${start} — ${end}. Kwitki liczą tylko dni przepracowane w tym punkcie.`;
    runPayrollPrint(kind, format, cards, {
      weekStart: start,
      weekEnd: end,
      scope: `Punkt: ${locationName(locationId)}`,
      approval,
      payouts: [],
    });
  } catch (error) {
    info.textContent = `${error.message} Wydruk wymaga połączenia z serwerem.`;
  }
}

function mondayOf(value) {
  const date = new Date(`${value}T12:00:00`);
  const offset = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - offset);
  return localDateString(date);
}

function shiftDate(value, days) {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + days);
  return localDateString(date);
}

function buildWeeklyRows(cards) {
  const rows = new Map();
  for (const card of cards) {
    for (const worker of card.workers || []) {
      const key = worker.employeeId?.trim() || worker.name.trim().toLocaleLowerCase('pl-PL');
      const row = rows.get(key) || { name: worker.name, role: worker.role, days: new Map(), hours: 0, amount: 0 };
      // Ta sama osoba może w tygodniu pracować na różnych stanowiskach (np. kierowca jako pomoc).
      if (!row.role.split(' / ').includes(worker.role)) row.role = `${row.role} / ${worker.role}`;
      const pay = payFor(worker, card);
      const day = row.days.get(card.workDate);
      row.days.set(card.workDate, day
        ? {
          hours: Math.round((day.hours + pay.hours) * 100) / 100,
          rate: Math.max(day.rate, pay.rate),
          amount: Math.round((day.amount + pay.amount) * 100) / 100,
        }
        : { hours: pay.hours, rate: pay.rate, amount: pay.amount });
      row.hours = Math.round((row.hours + pay.hours) * 100) / 100;
      row.amount = Math.round((row.amount + pay.amount) * 100) / 100;
      rows.set(key, row);
    }
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name, 'pl'));
}

function reportEmployeeKey(worker) {
  return worker.employeeId?.trim()
    || worker.name.trim().toLocaleLowerCase('pl-PL');
}

function appendCell(row, value, className = '', tagName = 'td') {
  const cell = document.createElement(tagName);
  if (className) cell.className = className;
  if (value instanceof Node) cell.append(value);
  else cell.textContent = value;
  row.append(cell);
  return cell;
}

function renderManagerSchedules() {
  const body = document.querySelector('#managerSchedulesBody');
  body.replaceChildren();
  document.querySelector('#scheduleEmpty').classList.toggle('hidden', managerSchedules.length > 0);
  for (const schedule of managerSchedules) {
    const row = document.createElement('tr');
    appendCell(row, schedule.workDate);
    appendCell(row, schedule.locationName || locationName(schedule.locationId));
    appendCell(row, `${schedule.employeeName} · ${schedule.role === 'pomoc' ? 'Pomoc kuchenna' : schedule.role}`);
    appendCell(row, schedule.phone || '—');
    appendCell(row, schedule.scheduledStart);
    appendCell(row, schedule.registration || '—');
    appendCell(row, schedule.assignedBy);
    body.append(row);
  }
}

function renderManagerEmployees() {
  const body = document.querySelector('#managerEmployeesBody');
  body.replaceChildren();
  for (const employee of serverConfig.employees) {
    const row = document.createElement('tr');
    appendCell(row, employee.name);
    appendCell(row, employee.role === 'pomoc' ? 'Pomoc kuchenna' : employee.role);
    const phoneCell = document.createElement('td');
    const phone = document.createElement('input');
    phone.type = 'tel';
    phone.value = employee.phone || '';
    phone.placeholder = '+48 123 456 789';
    phone.setAttribute('aria-label', `Telefon pracownika ${employee.name}`);
    phoneCell.append(phone);
    row.append(phoneCell);
    const actionCell = document.createElement('td');
    const saveButton = el('button', 'small-button', 'Zapisz');
    saveButton.type = 'button';
    saveButton.addEventListener('click', () => void saveEmployeePhone(employee, phone, saveButton));
    actionCell.append(saveButton);
    row.append(actionCell);
    body.append(row);
  }
}

function renderManagerNotifications() {
  const body = document.querySelector('#notificationsBody');
  body.replaceChildren();
  for (const notification of managerNotifications) {
    const row = document.createElement('tr');
    appendCell(row, notification.subject);
    appendCell(row, notification.recipient);
    appendCell(row, ({
      pending: 'Oczekuje',
      sending: 'Wysyłanie',
      sent: 'Wysłano',
      failed: 'Błąd',
    })[notification.status] || notification.status);
    const details = document.createElement('td');
    details.textContent = notification.status === 'sent'
      ? new Date(notification.sentAt).toLocaleString('pl-PL')
      : notification.lastError || '—';
    if (notification.status === 'failed') {
      const retry = el('button', 'small-button', 'Ponów');
      retry.type = 'button';
      retry.addEventListener('click', () => void retryNotification(notification));
      details.append(document.createElement('br'), retry);
    }
    row.append(details);
    body.append(row);
  }
  const pending = managerNotifications.filter((item) => item.status === 'pending').length;
  const recipient = serverConfig.managerEmail || 'vulpescancrosa@gmail.com';
  const mailStatus = serverConfig.emailConfigured
    ? 'SMTP jest skonfigurowane.'
    : 'SMTP nie jest skonfigurowane; e-maile pozostaną w kolejce.';
  document.querySelector('#notificationStatus').textContent = pending
    ? `${pending} wiadomości w kolejce. Odbiorca: ${recipient}. ${mailStatus}`
    : `E-maile o zmianach grafiku trafiają na ${recipient}. ${mailStatus} SMS nie jest jeszcze wysyłany.`;
}

function renderManager() {
  renderManagerSchedules();
  renderManagerEmployees();
  renderManagerNotifications();
  const start = document.querySelector('#weekStartInput').value;
  const dates = Array.from({ length: 7 }, (_, index) => shiftDate(start, index));
  const cardBody = document.querySelector('#managerCardsBody');
  cardBody.replaceChildren();
  const sortedCards = [...managerCards].sort((a, b) => a.workDate.localeCompare(b.workDate) || a.locationId.localeCompare(b.locationId));
  document.querySelector('#managerEmpty').classList.toggle('hidden', sortedCards.length > 0);
  for (const record of sortedCards) {
    const row = document.createElement('tr');
    const card = record.card;
    appendCell(row, record.workDate);
    appendCell(row, locationName(record.locationId));
    const status = el('span', `status-pill ${card.status === 'closed' ? '' : 'open'}`, card.status === 'closed' ? 'Zamknięta' : 'Otwarta');
    appendCell(row, status);
    appendCell(row, money(dailyTurnover(card)));
    appendCell(row, (card.workers || []).map((worker) => worker.name).join(', ') || '—');
    appendCell(row, card.closedAt ? new Date(card.closedAt).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '—');
    const detailCell = document.createElement('td');
    const detailButton = el('button', 'small-button', 'Podgląd');
    detailButton.type = 'button';
    detailButton.addEventListener('click', () => {
      selectedManagerCardId = record.id;
      renderManager();
    });
    detailCell.append(detailButton);
    row.append(detailCell);
    cardBody.append(row);
  }
  const selectedRecord = sortedCards.find((record) => record.id === selectedManagerCardId);
  const detail = document.querySelector('#managerCardDetail');
  if (selectedRecord) {
    renderManagerCardDetails(selectedRecord);
    detail.classList.remove('hidden');
  } else {
    detail.classList.add('hidden');
    selectedManagerCardId = '';
  }

  const workers = buildWeeklyRows(managerCards.map((record) => record.card));
  const head = document.querySelector('#weeklyHead');
  const body = document.querySelector('#weeklyBody');
  const foot = document.querySelector('#weeklyFoot');
  head.replaceChildren();
  body.replaceChildren();
  foot.replaceChildren();
  document.querySelector('#weeklyEmpty').classList.toggle('hidden', workers.length > 0);
  const header = document.createElement('tr');
  appendCell(header, 'Imię i nazwisko', '', 'th');
  appendCell(header, 'Rola', '', 'th');
  for (const date of dates) appendCell(header, new Date(`${date}T12:00:00`).toLocaleDateString('pl-PL', { weekday: 'short', day: '2-digit', month: '2-digit' }), '', 'th');
  appendCell(header, 'Godziny', '', 'th');
  appendCell(header, 'Tygodniówka', '', 'th');
  appendCell(header, 'Wypłata', '', 'th');
  head.append(header);

  let totalHours = 0;
  let totalPay = 0;
  for (const worker of workers) {
    const row = document.createElement('tr');
    appendCell(row, worker.name);
    appendCell(row, worker.role === 'pomoc' ? 'Pomoc kuchenna' : worker.role);
    for (const date of dates) {
      const day = worker.days.get(date);
      const cell = document.createElement('td');
      cell.className = 'weekly-cell';
      if (day) {
        cell.append(el('strong', '', `${formatNumber(day.hours)} h`));
        cell.append(el('span', '', `${day.rate} zł/h · ${money(day.amount)}`));
      } else {
        cell.textContent = '—';
      }
      row.append(cell);
    }
    appendCell(row, `${formatNumber(worker.hours)} h`, 'weekly-total');
    appendCell(row, money(worker.amount), 'weekly-total');
    const payoutCell = document.createElement('td');
    const payout = managerPayouts.find((item) => item.employeeKey === reportEmployeeKey(worker));
    if (payout) {
      payoutCell.textContent = `Wypłacono ${money(payout.amount)} · ${payout.paymentMethod === 'gotowka' ? 'gotówka' : 'przelew'} · ${new Date(payout.paidAt).toLocaleDateString('pl-PL')}`;
    } else if (payrollApproval?.isCurrent) {
      const payButton = el('button', 'small-button', 'Zapisz wypłatę');
      payButton.type = 'button';
      payButton.addEventListener('click', () => void recordPayout(worker));
      payoutCell.append(payButton);
    } else {
      payoutCell.textContent = 'Po zatwierdzeniu';
    }
    row.append(payoutCell);
    body.append(row);
    totalHours += worker.hours;
    totalPay += worker.amount;
  }
  if (workers.length) {
    const footer = document.createElement('tr');
    appendCell(footer, 'Suma tygodnia', 'weekly-total');
    appendCell(footer, '');
    for (let index = 0; index < dates.length; index += 1) appendCell(footer, '');
    appendCell(footer, `${formatNumber(totalHours)} h`, 'weekly-total');
    appendCell(footer, money(totalPay), 'weekly-total');
    appendCell(footer, '');
    foot.append(footer);
  }

  const approvalLabel = document.querySelector('#payrollApproval');
  if (!payrollApproval) {
    approvalLabel.textContent = 'Tygodniówka nie została zatwierdzona.';
    approvalLabel.classList.remove('approval-stale');
  } else {
    const when = new Date(payrollApproval.approvedAt).toLocaleString('pl-PL');
    const state = payrollApproval.isCurrent ? 'zatwierdzono' : 'zatwierdzono, ale dane od tego czasu uległy zmianie';
    const snapshot = payrollApproval.snapshot;
    approvalLabel.textContent = `Wersja ${state} przez ${payrollApproval.managerName} · ${when} · ${snapshot.employeeCount} osób · ${money(snapshot.totalAmount)}.`;
    approvalLabel.classList.toggle('approval-stale', !payrollApproval.isCurrent);
  }
}

async function saveEmployeePhone(employee, phoneInput, button) {
  button.disabled = true;
  try {
    const response = await fetch(`/api/employees/${encodeURIComponent(employee.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: phoneInput.value.trim() }),
    });
    const result = await responseJson(response);
    if (!response.ok) throw new Error(result.error || `Nie udało się zapisać telefonu (${response.status}).`);
    serverConfig.employees = serverConfig.employees.map((item) => item.id === employee.id ? result.employee : item);
    await dbPutMany({ directory: { id: 'main', ...serverConfig } });
    renderManagerEmployees();
    setNotice(`Zapisano telefon pracownika ${result.employee.name}.`);
  } catch (error) {
    setNotice(error.message, true);
  } finally {
    button.disabled = false;
  }
}

async function saveSchedule(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const managerName = document.querySelector('#managerNameInput').value.trim();
  if (!managerName) {
    setNotice('Wpisz imię i nazwisko menadżera układającego grafik.', true);
    document.querySelector('#managerNameInput').focus();
    return;
  }
  const employee = serverConfig.employees.find((item) => item.id === form.elements.employeeId.value);
  try {
    const response = await fetch('/api/schedules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employeeId: form.elements.employeeId.value,
        locationId: form.elements.locationId.value,
        workDate: form.elements.workDate.value,
        scheduledStart: form.elements.scheduledStart.value,
        vehicleId: employee?.role === 'kierowca' ? form.elements.vehicleId.value : '',
        managerName,
      }),
    });
    const result = await responseJson(response);
    if (!response.ok) throw new Error(result.error || `Nie udało się zapisać grafiku (${response.status}).`);
    await refreshManager();
    if (result.notification?.status === 'sent') {
      setNotice(`Zapisano grafik ${employee?.name || ''}; powiadomienie e-mail wysłano.`);
    } else if (result.notification?.status === 'failed') {
      setNotice(`Zapisano grafik, ale wysyłka e-mail nie powiodła się: ${result.notification.lastError}`, true);
    } else if (result.unchanged) {
      setNotice('Ten wpis grafiku nie wymagał zmian.');
    } else {
      setNotice(`Zapisano grafik ${employee?.name || ''}. E-mail oczekuje w kolejce — serwer nie ma skonfigurowanego SMTP.`);
    }
  } catch (error) {
    setNotice(error.message, true);
  }
}

async function retryNotification(notification) {
  try {
    const response = await fetch(`/api/notifications/${encodeURIComponent(notification.id)}/retry`, { method: 'POST' });
    const result = await responseJson(response);
    if (!response.ok) throw new Error(result.error || `Nie udało się ponowić wysyłki (${response.status}).`);
    await refreshManager();
    setNotice('Wysłano ponownie powiadomienie e-mail.');
  } catch (error) {
    setNotice(error.message, true);
  }
}

function renderManagerCardDetails(record) {
  const card = record.card;
  document.querySelector('#managerCardDetailTitle').textContent = `${locationName(record.locationId)} · ${record.workDate}`;
  const body = document.querySelector('#managerCardDetailBody');
  body.replaceChildren();
  const addBlock = (title, lines) => {
    const block = el('div', 'detail-block');
    block.append(el('strong', '', title));
    for (const line of lines) block.append(el('p', '', line));
    body.append(block);
  };
  const virtual = virtualCash(card);
  const hasCounted = card.countedCash !== null && card.countedCash !== undefined;
  addBlock('Kasetka', [
    `Poprzedni stan: ${card.previousCash === null ? '—' : money(card.previousCash)}`,
    `Stan wirtualny: ${virtual === null ? '—' : money(virtual)}`,
    `Przeliczono: ${hasCounted ? money(card.countedCash) : '—'}`,
    `Różnica (przeliczono − wirtualny): ${virtual === null || !hasCounted ? '—' : money(Number(card.countedCash) - virtual)}`,
    `Wypłaty z kasetki: ${money(card.cashPayouts || 0)} · kwota zabrana: ${money(card.cashTaken || 0)}`,
    `Weryfikował(a): ${card.cashVerifiedBy || '—'}`,
  ]);
  addBlock('Zespół i wynagrodzenie', card.workers.length
    ? card.workers.map((worker) => {
      const pay = payFor(worker, card);
      const role = worker.role === 'pomoc' ? 'Pomoc kuchenna' : worker.role;
      const vehicle = worker.vehicleId ? ` · ${vehicleName(worker.vehicleId)}` : '';
      const checks = worker.role === 'kierowca'
        ? ` · ${worker.trips || 0} kursów · kontrola auta ${Object.values(worker.vehicleChecks || {}).filter(Boolean).length}/5`
        : '';
      return `${worker.name} (${role}) · wejście ${formatDateTime(worker.checkIn)} · wyjście ${formatDateTime(worker.checkOut)} · ${formatNumber(pay.hours)} h × ${pay.rate} zł/h = ${money(pay.amount)}${vehicle}${checks}`;
    })
    : ['Brak pracowników.']);
  const groupedSales = new Map();
  for (const sale of card.sales) {
    const key = `${sale.channel} · ${sale.payment}`;
    groupedSales.set(key, (groupedSales.get(key) || 0) + Number(sale.amount || 0));
  }
  addBlock('Sprzedaż', groupedSales.size
    ? [...groupedSales].map(([key, amount]) => `${key}: ${money(amount)}`)
    : ['Brak wpisów.']);
  addBlock('Zakupy', card.purchases.length
    ? card.purchases.map((item) => `${item.vendor}: ${money(item.amount)} · ${item.paidFromLabel || item.paidFrom}${item.buyer ? ` · ${item.buyer}` : ''}${item.receiptNumber ? ` · dok. ${item.receiptNumber}` : ''}`)
    : ['Brak wpisów.']);
  addBlock('Tankowania', card.fuel.length
    ? card.fuel.map((item) => `${card.workers.find((worker) => worker.id === item.workerId)?.name || 'Kierowca'} · ${fuelLabel(item)}: ${fuelAmounts(item)}${fuelLiters(item) ? ` · ${fuelLiters(item)}` : ''}${item.invoiceNumber ? ` · faktura ${item.invoiceNumber}` : ''}`)
    : ['Brak wpisów.']);
  const drivers = card.workers.filter((worker) => worker.role === 'kierowca');
  addBlock('Bilans kierowców', drivers.length
    ? drivers.map((driver) => {
      const balance = driverBalance(driver, card);
      const km = mileage(driver);
      return `${driver.name}: do oddania ${money(balance.handOver)} (tankowanie ${money(balance.fuel)}, zaliczka ${money(balance.advance)})${km === null ? '' : ` · ${formatNumber(km, 0)} km`}`;
    })
    : ['Brak kierowców.']);
  const dough = doughSummary(card);
  const usedText = ['small', 'medium', 'large'].map((size) => (dough.used[size] === null ? '—' : dough.used[size])).join(' / ');
  addBlock('Ser i ciasto', [
    `Ser: start ${card.cheeseStart ?? '—'} · koniec ${card.cheeseEnd ?? '—'}`,
    `Ciasto zeszło (M / Ś / D): ${usedText}`,
  ]);
  const toOrder = orderList(card).filter((item) => item.toOrder > 0);
  addBlock('Do zamówienia', toOrder.length
    ? toOrder.map((item) => `${item.vendor} · ${item.name.replace('|', ' ·')}: ${item.toOrder}`)
    : ['Brak pozycji (lub spis nieuzupełniony).']);
  addBlock('Partie ciasta', card.doughBatches.length
    ? card.doughBatches.map((item) => `${item.label || 'Partia'}: małe ${item.small}, średnie ${item.medium}, duże ${item.large}`)
    : ['Brak wpisów.']);
  addBlock('Gotówka szefów', card.ownerCash.length
    ? card.ownerCash.map((item) => `${money(item.amount)}${item.note ? ` · ${item.note}` : ''}`)
    : ['Brak wpisów.']);
  addBlock('Zamknięcie', [
    card.status === 'closed' ? `Zamknięto: ${new Date(card.closedAt).toLocaleString('pl-PL')}` : 'Karta otwarta.',
    `Łączny utarg: ${money(dailyTurnover(card))}`,
  ]);
}

async function refreshManager() {
  const start = document.querySelector('#weekStartInput').value;
  if (!start) return;
  const end = shiftDate(start, 6);
  try {
    const response = await fetch(`/api/cards?from=${encodeURIComponent(start)}&to=${encodeURIComponent(end)}`);
    if (!response.ok) throw new Error(`Nie udało się pobrać kart (${response.status}).`);
    managerCards = await responseJson(response);
    const approvalResponse = await fetch(`/api/payroll-approvals?from=${encodeURIComponent(start)}`);
    if (!approvalResponse.ok) throw new Error(`Nie udało się pobrać zatwierdzenia (${approvalResponse.status}).`);
    payrollApproval = (await responseJson(approvalResponse)).approval;
    const payoutsResponse = await fetch(`/api/payouts?from=${encodeURIComponent(start)}`);
    if (!payoutsResponse.ok) throw new Error(`Nie udało się pobrać rejestru wypłat (${payoutsResponse.status}).`);
    managerPayouts = await responseJson(payoutsResponse);
    const scheduleDate = document.querySelector('#scheduleForm').elements.workDate.value;
    const [schedulesResponse, notificationsResponse] = await Promise.all([
      fetch(`/api/schedules?from=${encodeURIComponent(scheduleDate)}&to=${encodeURIComponent(scheduleDate)}`),
      fetch('/api/notifications'),
    ]);
    const scheduleResult = await responseJson(schedulesResponse);
    if (!schedulesResponse.ok) throw new Error(scheduleResult.error || `Nie udało się pobrać grafiku (${schedulesResponse.status}).`);
    const notificationsResult = await responseJson(notificationsResponse);
    if (!notificationsResponse.ok) throw new Error(notificationsResult.error || `Nie udało się pobrać powiadomień (${notificationsResponse.status}).`);
    managerSchedules = scheduleResult;
    managerNotifications = notificationsResult;
    renderManager();
    await refreshReopenRequests();
    setNotice(`Pobrano ${managerCards.length} kart · ${start} — ${end}`);
  } catch (error) {
    setNotice(`${error.message} Menadżer wymaga połączenia z serwerem.`, true);
  }
}

async function refreshReopenRequests() {
  const box = document.querySelector('#reopenRequests');
  if (!box) return;
  const response = await fetch('/api/reopen-requests');
  const requests = response.ok ? await responseJson(response) : [];
  box.classList.toggle('hidden', !requests.length);
  const list = el('div', 'reopen-list');
  for (const request of requests) {
    const row = el('div', 'reopen-item');
    const text = el('div', 'reopen-text');
    text.append(el('strong', '', `${locationName(request.locationId)} · ${request.workDate}`),
      el('span', '', `${request.requestedBy}, ${new Date(request.requestedAt).toLocaleString('pl-PL', { hourCycle: 'h23' })}: ${request.reason}`));
    const actions = el('div', 'reopen-actions');
    for (const [action, label, className] of [['reopen', 'Otwórz dzień', 'button primary'], ['reopen-reject', 'Odrzuć', 'button secondary']]) {
      const control = el('button', className, label);
      control.type = 'button';
      control.addEventListener('click', async () => {
        try {
          await reopenCard(request.locationId, request.workDate, action);
          setNotice(action === 'reopen' ? `Otwarto ponownie: ${locationName(request.locationId)} ${request.workDate}.` : 'Prośba odrzucona.');
          await refreshManager();
        } catch (error) {
          setNotice(error.message, true);
        }
      });
      actions.append(control);
    }
    row.append(text, actions);
    list.append(row);
  }
  box.replaceChildren(el('h3', '', `Prośby o ponowne otwarcie dnia (${requests.length})`), list);
}

async function recordPayout(worker) {
  if (!payrollApproval?.isCurrent) {
    setNotice('Zatwierdź aktualną tygodniówkę przed rejestrowaniem wypłat.', true);
    return;
  }
  const managerName = document.querySelector('#managerNameInput').value.trim();
  if (!managerName) {
    setNotice('Wpisz imię i nazwisko menadżera realizującego wypłatę.', true);
    document.querySelector('#managerNameInput').focus();
    return;
  }
  const confirmed = window.confirm(`Czy potwierdzasz faktyczną wypłatę ${money(worker.amount)} dla ${worker.name}?`);
  if (!confirmed) return;
  try {
    const response = await fetch('/api/payouts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        weekStart: document.querySelector('#weekStartInput').value,
        employeeKey: reportEmployeeKey(worker),
        managerName,
        paymentMethod: document.querySelector('#payoutMethodSelect').value,
      }),
    });
    const result = await responseJson(response);
    if (!response.ok) throw new Error(result.error || `Nie udało się zarejestrować wypłaty (${response.status}).`);
    managerPayouts.push(result.payout);
    renderManager();
    setNotice(`Zarejestrowano wypłatę ${money(result.payout.amount)} dla ${result.payout.employeeName}.`);
  } catch (error) {
    setNotice(error.message, true);
  }
}

async function approvePayroll() {
  const weekStart = document.querySelector('#weekStartInput').value;
  const managerName = document.querySelector('#managerNameInput').value.trim();
  if (!managerName) {
    setNotice('Wpisz imię i nazwisko menadżera zatwierdzającego.', true);
    document.querySelector('#managerNameInput').focus();
    return;
  }
  try {
    const response = await fetch('/api/payroll-approvals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weekStart, managerName }),
    });
    const result = await responseJson(response);
    if (!response.ok) throw new Error(result.error || `Nie udało się zatwierdzić tygodniówki (${response.status}).`);
    payrollApproval = result.approval;
    renderManager();
    setNotice('Tygodniówka została zatwierdzona. Wypłata pozostaje do ręcznej realizacji.');
  } catch (error) {
    setNotice(error.message, true);
  }
}

function csvCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

function exportCsv() {
  const start = document.querySelector('#weekStartInput').value;
  const dates = Array.from({ length: 7 }, (_, index) => shiftDate(start, index));
  const rows = [['Imię i nazwisko', 'Rola', 'Data', 'Punkt', 'Godziny', 'Stawka (zł/h)', 'Dniówka (zł)']];
  for (const worker of buildWeeklyRows(managerCards.map((record) => record.card))) {
    for (const date of dates) {
      const day = worker.days.get(date);
      if (day) rows.push([worker.name, worker.role, date, '', formatNumber(day.hours), day.rate, formatNumber(day.amount)]);
    }
  }
  for (const row of rows) {
    if (row[2]) {
      const record = managerCards.find((item) => item.workDate === row[2] && item.card.workers.some((worker) => worker.name === row[0]));
      if (record) row[3] = locationName(record.locationId);
    }
  }
  const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(';')).join('\r\n')}`;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `vulpine-pizza-${start}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

let accounts = { refresh: async () => {} };

function setView(view) {
  activeView = view;
  for (const tab of document.querySelectorAll('.tab')) tab.classList.toggle('active', tab.dataset.tab === view);
  document.querySelector('#pointView').classList.toggle('hidden', view !== 'point');
  document.querySelector('#managerView').classList.toggle('hidden', view !== 'manager');
  refreshIssueDock(currentCard);
  if (view === 'manager') {
    void refreshManager();
    void accounts.refresh();
  }
}

function setUpNavigation() {
  for (const tab of document.querySelectorAll('.tab')) {
    tab.addEventListener('click', () => setView(tab.dataset.tab));
  }
  document.querySelector('#locationSelect').addEventListener('change', () => void loadCurrentCard());
  document.querySelector('#workDateInput').addEventListener('change', () => void loadCurrentCard());
  document.querySelector('#weekStartInput').addEventListener('change', (event) => {
    event.currentTarget.value = mondayOf(event.currentTarget.value);
    void refreshManager();
  });
  document.querySelector('#refreshManagerButton').addEventListener('click', () => void refreshManager());
  document.querySelector('#scheduleForm').addEventListener('submit', (event) => void saveSchedule(event));
  document.querySelector('#scheduleForm').elements.employeeId.addEventListener('change', (event) => {
    const employee = serverConfig.employees.find((item) => item.id === event.currentTarget.value);
    const isDriver = employee?.role === 'kierowca';
    document.querySelector('#scheduleVehicleField').classList.toggle('hidden', !isDriver);
    event.currentTarget.form.elements.vehicleId.disabled = !isDriver;
    if (!isDriver) event.currentTarget.form.elements.vehicleId.value = '';
  });
  document.querySelector('#scheduleForm').elements.workDate.addEventListener('change', () => void refreshManager());
  for (const button of document.querySelectorAll('[data-manager-print]')) {
    button.addEventListener('click', () => {
      const [kind, format] = button.dataset.managerPrint.split(':');
      const start = document.querySelector('#weekStartInput').value;
      runPayrollPrint(kind, format, managerCards.map((record) => record.card), {
        weekStart: start,
        weekEnd: shiftDate(start, 6),
        scope: 'Wszystkie punkty',
        approval: payrollApproval,
        payouts: managerPayouts,
      });
    });
  }
  for (const button of document.querySelectorAll('[data-point-print]')) {
    button.addEventListener('click', () => {
      const [kind, format] = button.dataset.pointPrint.split(':');
      void printPointPayroll(kind, format);
    });
  }
  const pointWeekInput = document.querySelector('#pointWeekInput');
  pointWeekInput.value = mondayOf(shiftDate(currentWorkDate(), -7));
  pointWeekInput.addEventListener('change', () => {
    if (pointWeekInput.value) pointWeekInput.value = mondayOf(pointWeekInput.value);
  });
  document.querySelector('#exportButton').addEventListener('click', exportCsv);
  document.querySelector('#approvePayrollButton').addEventListener('click', () => void approvePayroll());
  document.querySelector('#closeManagerDetail').addEventListener('click', () => {
    selectedManagerCardId = '';
    document.querySelector('#managerCardDetail').classList.add('hidden');
  });
  document.querySelector('#closeDayButton').addEventListener('click', () => void closeCurrentDay());
  document.querySelector('#useServerButton').addEventListener('click', () => void resolveConflict(false));
  document.querySelector('#keepLocalButton').addEventListener('click', () => void resolveConflict(true));
}

function configureSelectors() {
  const locationSelect = document.querySelector('#locationSelect');
  for (const location of serverConfig.locations) {
    const option = el('option', '', location.name);
    option.value = location.id;
    locationSelect.append(option);
  }
  for (const employee of serverConfig.employees) {
    const listId = {
      kucharz: 'cookOptions',
      pomoc: 'assistantOptions',
      kierowca: 'driverOptions',
    }[employee.role];
    if (!listId) continue;
    const option = el('option');
    option.value = employee.name;
    document.querySelector(`#${listId}`).append(option);
  }
  const vehicleSelect = document.querySelector('#workerForm select[name="vehicleId"]');
  const scheduleVehicleSelect = document.querySelector('#scheduleForm select[name="vehicleId"]');
  for (const vehicle of serverConfig.vehicles) {
    const option = el('option', '', `${vehicle.id.replace('-', ' ').toUpperCase()} · ${vehicle.registration} · ${vehicle.fuel}`);
    option.value = vehicle.id;
    vehicleSelect.append(option);
    const scheduledVehicle = option.cloneNode(true);
    if (scheduledVehicle.textContent.startsWith('AUTO')) {
      scheduledVehicle.textContent = scheduledVehicle.textContent.replace(/^AUTO \d+ · /, '');
    }
    scheduleVehicleSelect.append(scheduledVehicle);
  }
  const scheduleForm = document.querySelector('#scheduleForm');
  for (const location of serverConfig.locations) {
    const option = el('option', '', location.name);
    option.value = location.id;
    scheduleForm.elements.locationId.append(option);
  }
  for (const employee of serverConfig.employees) {
    const roleLabel = employee.role === 'pomoc' ? 'Pomoc kuchenna' : employee.role[0].toUpperCase() + employee.role.slice(1);
    const option = el('option', '', `${employee.name} · ${roleLabel}`);
    option.value = employee.id;
    scheduleForm.elements.employeeId.append(option);
  }
  const today = localDateString();
  // Dzień pracy 14:00–02:00: po północy (do 6:00) karta nadal dotyczy poprzedniej daty.
  document.querySelector('#workDateInput').value = currentWorkDate();
  document.querySelector('#weekStartInput').value = mondayOf(today);
  const now = new Date();
  for (const input of document.querySelectorAll('#workerForm input[name="checkIn"]')) {
    input.value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  }
  scheduleForm.elements.workDate.value = today;
  document.querySelector('#workDateInput').lang = 'pl-PL';
  scheduleForm.elements.vehicleId.disabled = true;
  document.querySelector('.checklist').classList.add('hidden');
  document.querySelector('#scheduleVehicleField').classList.add('hidden');
  document.querySelector('#workerForm .driver-fields').classList.add('hidden');
  for (const input of document.querySelectorAll('.checklist input')) input.disabled = true;
}

function setUpEvents() {
  window.addEventListener('online', () => {
    void updateSyncStatus();
    void syncPendingCards();
  });
  window.addEventListener('offline', () => void updateSyncStatus());
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch((error) => console.error('Nie udało się zarejestrować trybu offline:', error));
  }
  // Serwer Node ma podgląd na żywo (SSE); na Cloudflare dane odświeżają się cyklicznie.
  const liveEvents = serverConfig.liveEvents !== false;
  if (!liveEvents) {
    pollTimer = window.setInterval(() => {
      if (!navigator.onLine || document.hidden) return;
      if (activeView === 'manager') void refreshManager();
      else void loadPointSchedules();
    }, 20_000);
    window.addEventListener('beforeunload', () => window.clearInterval(pollTimer));
  }
  if (liveEvents) try {
    const events = new EventSource('/api/events');
    events.addEventListener('card-updated', () => {
      if (activeView === 'manager') void refreshManager();
      if (activeView === 'point') void updateSyncStatus();
    });
    events.addEventListener('schedule-updated', () => {
      if (activeView === 'manager') void refreshManager();
      if (activeView === 'point') void loadPointSchedules();
    });
    events.addEventListener('directory-updated', async () => {
      await loadDirectory();
      if (activeView === 'manager') {
        renderManagerEmployees();
        renderManagerSchedules();
      }
    });
    events.onerror = () => {
      document.querySelector('#connectionText').textContent = navigator.onLine ? 'Ponawianie połączenia…' : 'Praca offline';
    };
  } catch (error) {
    console.error('Nie udało się uruchomić podglądu na żywo:', error);
  }
  refreshTimer = window.setInterval(() => {
    if (navigator.onLine) void syncPendingCards();
  }, 15_000);
  window.addEventListener('beforeunload', () => window.clearInterval(refreshTimer));
}

async function start() {
  if (window.location.protocol === 'file:') {
    throw new Error('Otworzono plik bezpośrednio. Uruchom npm.cmd start i otwórz http://localhost:4173 zamiast pliku public\\index.html.');
  }
  loginLinkError = await consumeLoginLink();
  await databasePromise;
  await loadDirectory();
  setUpSessionControls(serverConfig);
  if (serverConfig.user?.role === 'kierowca') {
    showDriverView(serverConfig);
    return;
  }
  if (serverConfig.user?.mustChange && serverConfig.user?.viaSession) {
    showPasswordChange(true);
    return;
  }
  configureSelectors();
  applyUserRole(serverConfig);
  accounts = setUpAccounts(serverConfig);
  setUpNavigation();
  setUpForms();
  setUpEvents();
  setUpPointDrivers(serverConfig, selectedLocation);
  if (serverConfig.user?.role !== 'punkt') setUpOfficeDrivers(serverConfig);
  await loadCurrentCard();
  await syncPendingCards();
}

start().catch((error) => {
  console.error('Nie udało się uruchomić aplikacji:', error);
  if (error.accessDenied) {
    for (const selector of ['#pointView', '#managerView', '.tabs']) document.querySelector(selector)?.classList.add('hidden');
    if (error.code === 'login') {
      showLogin();
      showLoginNotice(loginLinkError);
    }
    else showSyncAlert('Brak dostępu', error.message, true);
    return;
  }
  showSyncAlert('Nie udało się uruchomić aplikacji', error.message || 'Sprawdź obsługę lokalnej bazy danych w przeglądarce.', true);
});

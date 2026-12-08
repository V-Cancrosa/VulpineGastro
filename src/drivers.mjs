// Kierowcy, bez e-maili i SMS:
// - logowanie telefonu: komputer punktu pokazuje kod QR (jednorazowy, 10 min), kierowca go skanuje;
//   skan jest też potwierdzeniem obecności na punkcie. Biuro może wystawić link do skopiowania (24 h).
// - karta kierowcy: stan auta na start zmiany, miejsce pozostawienia auta na koniec.
//   Raporty widzi biuro (panel „Kierowcy”) i punkt (lista kierowców dnia przy kodzie QR).
import { LOCATIONS } from './domain.mjs';
import { randomToken, sha256 } from './passwords.mjs';

export const DRIVER_PREFIX = 'kierowca:';
const QR_LINK_MS = 10 * 60 * 1000;
const COPIED_LINK_MS = 24 * 60 * 60 * 1000;
export const DRIVER_SESSION_MS = 30 * 24 * 60 * 60 * 1000;

/** Data dnia pracy (14:00–02:00) w czasie polskim: do 6:00 rano liczy się poprzedni dzień. */
export function workDateWarsaw(now = new Date()) {
  const shifted = new Date(now.getTime() - 6 * 3_600_000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(shifted);
}

function text(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function kilometres(value, label, HttpError) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(String(value).replace(/\s/g, ''));
  if (!Number.isInteger(number) || number < 0 || number > 9_999_999) {
    throw new HttpError(400, `${label}: wpisz pełne kilometry (liczba całkowita) albo zostaw puste.`);
  }
  return number;
}

const locationName = (id) => LOCATIONS.find((location) => location.id === id)?.name ?? id;

function shiftRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    employeeId: row.employee_id,
    employeeName: row.employee_name,
    locationId: row.location_id,
    locationName: locationName(row.location_id),
    workDate: row.work_date,
    vehicleId: row.vehicle_id,
    registration: row.registration,
    status: row.status,
    startedAt: row.started_at,
    checkinAt: row.checkin_at ?? null,
    mechanicalOk: Boolean(row.start_ok),
    startIssues: row.start_issues,
    startKm: row.start_km ?? null,
    endedAt: row.ended_at ?? null,
    parkedAt: row.end_place,
    endNotes: row.end_notes,
    endKm: row.end_km ?? null,
  };
}

/**
 * @param {object} deps
 * @param {object} deps.db
 * @param {typeof Error} deps.HttpError
 * @param {Function} deps.json
 * @param {Function} deps.readJsonObject
 * @param {Function} deps.startSession (request, login, lifetimeMs) => Response z ciasteczkiem sesji
 */
export function createDrivers({ db, HttpError, json, readJsonObject, startSession }) {
  async function driverByLogin(login) {
    if (!login.startsWith(DRIVER_PREFIX)) return null;
    return db.get("SELECT id, name FROM employees WHERE id = ? AND role = 'kierowca'", login.slice(DRIVER_PREFIX.length));
  }

  /** Zalogowany kierowca jako użytkownik aplikacji (albo null). */
  async function driverUser(login) {
    const employee = await driverByLogin(login);
    if (!employee) return null;
    return {
      email: login, role: 'kierowca', locationId: null, label: employee.name, employeeId: employee.id,
      mustChange: false, hasPassword: false, owner: false,
    };
  }

  async function issueToken(login, kind, lifetimeMs, locationId, issuedBy) {
    const token = randomToken();
    const now = new Date();
    await db.batch([
      ['DELETE FROM login_tokens WHERE expires_at < ?', [new Date(now.getTime() - 86_400_000).toISOString()]],
      [`INSERT INTO login_tokens (token_hash, login, kind, location_id, issued_by, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [await sha256(token), login, kind, locationId, issuedBy, now.toISOString(), new Date(now.getTime() + lifetimeMs).toISOString()]],
    ]);
    return token;
  }

  /** POST /api/login-link/use — wymiana jednorazowego tokenu na sesję telefonu (30 dni). */
  async function useLink(request) {
    const body = await readJsonObject(request);
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    if (!token || token.length > 200) throw new HttpError(400, 'Brak kodu logowania.');
    const hash = await sha256(token);
    const now = new Date().toISOString();
    const result = await db.run(
      'UPDATE login_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?', now, hash, now);
    if (!result.changes) throw new HttpError(401, 'Kod wygasł albo został już użyty. Poproś punkt o nowy kod QR.');
    const row = await db.get('SELECT login, kind, location_id, issued_by FROM login_tokens WHERE token_hash = ?', hash);
    const employee = await driverByLogin(row.login);
    if (!employee) throw new HttpError(401, 'To konto kierowcy już nie istnieje.');
    if (row.kind === 'qr' && row.location_id) {
      await db.run('INSERT INTO driver_checkins (employee_id, location_id, work_date, at, issued_by) VALUES (?, ?, ?, ?, ?)',
        employee.id, row.location_id, workDateWarsaw(), now, row.issued_by);
    }
    return startSession(request, row.login, DRIVER_SESSION_MS);
  }

  async function openShift(employeeId) {
    return shiftRow(await db.get("SELECT * FROM driver_shifts WHERE employee_id = ? AND status = 'open' ORDER BY started_at DESC LIMIT 1", employeeId));
  }

  async function todaysCheckin(employeeId, workDate) {
    const row = await db.get('SELECT location_id, at FROM driver_checkins WHERE employee_id = ? AND work_date = ? ORDER BY at DESC LIMIT 1',
      employeeId, workDate);
    return row ? { locationId: row.location_id, locationName: locationName(row.location_id), at: row.at } : null;
  }

  async function driverState(user) {
    const workDate = workDateWarsaw();
    const schedule = await db.get(`SELECT location_id AS locationId, scheduled_start AS scheduledStart, vehicle_id AS vehicleId
      FROM schedules WHERE employee_id = ? AND work_date = ?`, user.employeeId, workDate);
    const last = shiftRow(await db.get(
      "SELECT * FROM driver_shifts WHERE employee_id = ? AND status = 'closed' ORDER BY ended_at DESC LIMIT 1", user.employeeId));
    return {
      workDate,
      schedule: schedule ?? null,
      checkin: await todaysCheckin(user.employeeId, workDate),
      shift: await openShift(user.employeeId),
      lastShift: last,
    };
  }

  async function startShift(request, user) {
    const body = await readJsonObject(request);
    if (await openShift(user.employeeId)) throw new HttpError(409, 'Masz już rozpoczętą zmianę. Najpierw ją zakończ.');
    if (!LOCATIONS.some((item) => item.id === body.locationId)) throw new HttpError(400, 'Wybierz punkt, z którego jeździsz.');
    const vehicleId = typeof body.vehicleId === 'string' && body.vehicleId ? body.vehicleId : null;
    const vehicle = vehicleId ? await db.get('SELECT id, registration FROM vehicles WHERE id = ?', vehicleId) : null;
    if (vehicleId && !vehicle) throw new HttpError(400, 'Nie znaleziono auta.');
    if (typeof body.mechanicalOk !== 'boolean') throw new HttpError(400, 'Zaznacz, czy auto jest sprawne mechanicznie.');
    const issues = text(body.issues, 2000);
    if (!body.mechanicalOk && !issues) throw new HttpError(400, 'Opisz, co jest nie tak z autem.');
    const startKm = kilometres(body.km, 'Licznik na start', HttpError);
    const workDate = workDateWarsaw();
    const checkin = await todaysCheckin(user.employeeId, workDate);
    const id = crypto.randomUUID();
    await db.run(`INSERT INTO driver_shifts
      (id, employee_id, employee_name, location_id, work_date, vehicle_id, registration, status, started_at,
       start_ok, start_issues, start_km, checkin_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?)`,
    id, user.employeeId, user.label, body.locationId, workDate, vehicle?.id ?? null, vehicle?.registration ?? '',
    new Date().toISOString(), body.mechanicalOk ? 1 : 0, issues, startKm,
    checkin?.locationId === body.locationId ? checkin.at : null);
    return json(201, { shift: shiftRow(await db.get('SELECT * FROM driver_shifts WHERE id = ?', id)) });
  }

  async function endShift(request, user) {
    const body = await readJsonObject(request);
    const shift = await openShift(user.employeeId);
    if (!shift) throw new HttpError(409, 'Nie masz rozpoczętej zmiany.');
    const parkedAt = text(body.parkedAt, 500);
    if (!parkedAt) throw new HttpError(400, 'Wpisz, gdzie zostało auto.');
    const endKm = kilometres(body.km, 'Licznik na koniec', HttpError);
    if (endKm !== null && shift.startKm !== null && endKm < shift.startKm) {
      throw new HttpError(400, `Licznik na koniec nie może być mniejszy niż na start (${shift.startKm} km).`);
    }
    await db.run(`UPDATE driver_shifts SET status = 'closed', ended_at = ?, end_place = ?, end_notes = ?, end_km = ?
      WHERE id = ? AND status = 'open'`, new Date().toISOString(), parkedAt, text(body.notes, 2000), endKm, shift.id);
    return json(200, { shift: shiftRow(await db.get('SELECT * FROM driver_shifts WHERE id = ?', shift.id)) });
  }

  /** Trasy zalogowanego kierowcy (zwraca null, gdy ścieżka nie jest jego). */
  async function driverRoute(request, url, user) {
    const { pathname } = url;
    if (request.method === 'GET' && pathname === '/api/driver') return json(200, await driverState(user));
    if (request.method === 'POST' && pathname === '/api/driver/start') return startShift(request, user);
    if (request.method === 'POST' && pathname === '/api/driver/end') return endShift(request, user);
    return null;
  }

  function loginUrl(request, token) {
    return `${new URL(request.url).origin}/?logowanie=${encodeURIComponent(token)}`;
  }

  /**
   * Trasy punktu i biura (zwraca null, gdy ścieżka nie pasuje).
   * Punkt: kod QR i lista kierowców tylko dla swojego punktu. Biuro: wszystko + link do skopiowania.
   */
  async function staffRoute(request, url, user, { isOffice }) {
    const { pathname } = url;
    if (request.method === 'GET' && pathname === '/api/driver-shifts') {
      const from = url.searchParams.get('from') || workDateWarsaw();
      const to = url.searchParams.get('to') || from;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new HttpError(400, 'Podaj daty RRRR-MM-DD.');
      const locationId = isOffice ? url.searchParams.get('locationId') || null : user.locationId;
      const rows = await db.all(`SELECT * FROM driver_shifts WHERE work_date >= ? AND work_date <= ? AND (? IS NULL OR location_id = ?)
        ORDER BY work_date DESC, started_at DESC LIMIT 500`, from, to, locationId, locationId);
      return json(200, rows.map(shiftRow));
    }

    const linkPath = pathname.match(/^\/api\/employees\/([^/]+)\/login-link$/);
    if (linkPath && request.method === 'POST') {
      const employee = await db.get("SELECT id, name FROM employees WHERE id = ? AND role = 'kierowca'", decodeURIComponent(linkPath[1]));
      if (!employee) throw new HttpError(404, 'Kod logowania można wystawić tylko kierowcy.');
      const body = await readJsonObject(request);
      const kind = body.kind === 'link' ? 'link' : 'qr';
      if (kind === 'link' && !isOffice) throw new HttpError(403, 'Link do skopiowania wystawia tylko biuro.');
      const locationId = isOffice ? body.locationId || null : user.locationId;
      if (kind === 'qr' && !LOCATIONS.some((location) => location.id === locationId)) throw new HttpError(400, 'Wybierz punkt.');
      const lifetime = kind === 'qr' ? QR_LINK_MS : COPIED_LINK_MS;
      const token = await issueToken(DRIVER_PREFIX + employee.id, kind, lifetime, kind === 'qr' ? locationId : null, user.email);
      return json(200, {
        url: loginUrl(request, token),
        employeeName: employee.name,
        expiresAt: new Date(Date.now() + lifetime).toISOString(),
      });
    }
    return null;
  }

  return { driverUser, useLink, driverRoute, staffRoute };
}

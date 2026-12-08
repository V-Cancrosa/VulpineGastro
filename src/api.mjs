// API Karty Dnia niezależne od platformy: przyjmuje Request, zwraca Response.
// Używane przez serwer Node (src/server.mjs) i Cloudflare Worker (src/worker.mjs).
import { seedDemoDirectory } from './demo-directory.mjs';
import { isUniqueViolation } from './db.mjs';
import { hashPassword, randomToken, sha256, verifyPassword } from './passwords.mjs';
import { buildWeeklyReport, LOCATIONS, roundMoney, validateCard } from './domain.mjs';
import { createDrivers, DRIVER_PREFIX } from './drivers.mjs';

const MAX_BODY_BYTES = 1_000_000;
const SMTP_PENDING = 'SMTP nie skonfigurowany; wiadomość oczekuje w kolejce.';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function json(status, value) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function readJson(request) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > MAX_BODY_BYTES) throw new HttpError(413, 'Żądanie przekracza limit 1 MB.');
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) throw new HttpError(413, 'Żądanie przekracza limit 1 MB.');
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Nieprawidłowy JSON.');
  }
}

export async function readJsonObject(request) {
  const body = await readJson(request);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Treść żądania musi być obiektem JSON.');
  return body;
}

function parseCardRow(row) {
  return {
    id: `${row.location_id}:${row.work_date}`,
    locationId: row.location_id,
    workDate: row.work_date,
    version: Number(row.version),
    updatedAt: row.updated_at,
    card: JSON.parse(row.payload),
  };
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validWeekStart(value) {
  return validDate(value) && new Date(`${value}T00:00:00Z`).getUTCDay() === 1;
}

function weekEndDate(start) {
  const date = new Date(`${start}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 6);
  return date.toISOString().slice(0, 10);
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function hashCardRecords(records) {
  return sha256Hex(JSON.stringify(records.map((record) => ({
    locationId: record.locationId,
    workDate: record.workDate,
    version: record.version,
    card: record.card,
  }))));
}

function employeeKey(employee) {
  return employee.employeeId?.trim()
    || employee.name.trim().toLocaleLowerCase('pl-PL');
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOGIN_PATTERN = /^[a-z0-9][a-z0-9._@+-]{2,63}$/;
const SESSION_COOKIE = 'vg_session';
const SESSION_LONG_MS = 30 * 24 * 60 * 60 * 1000; // „zapamiętaj to urządzenie” (komputer punktu)
const SESSION_SHORT_MS = 12 * 60 * 60 * 1000;
const MAX_FAILED_LOGINS = 5;
const LOCK_MS = 15 * 60 * 1000;
const MIN_PASSWORD = 8;

export const ROLES = {
  punkt: 'Punkt',
  menadzer: 'Menadżer',
  szef: 'Szef',
  serwis: 'Serwis',
};

function isOffice(user) {
  return user.role === 'menadzer' || user.role === 'szef' || user.role === 'serwis';
}

function requireOffice(user) {
  if (!isOffice(user)) throw new HttpError(403, 'Ta funkcja jest dostępna tylko dla biura (menadżer, szef, serwis).');
}

function requireService(user) {
  if (user.role !== 'serwis' && user.role !== 'szef') throw new HttpError(403, 'Konta mogą zmieniać tylko szef i serwis.');
}

function readCookie(request, name) {
  const match = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(request.headers.get('cookie') || '');
  return match ? decodeURIComponent(match[1]) : '';
}

function sessionCookie(request, token, maxAgeMs) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  const age = maxAgeMs === null ? '' : `; Max-Age=${Math.floor(maxAgeMs / 1000)}`;
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict${secure}${age}`;
}

function withCookie(response, cookie) {
  response.headers.append('Set-Cookie', cookie);
  return response;
}

function validNewPassword(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD || password.length > 200) {
    throw new HttpError(400, `Hasło musi mieć co najmniej ${MIN_PASSWORD} znaków.`);
  }
  return password;
}

function requireLocation(user, locationId) {
  if (user.role === 'punkt' && user.locationId !== locationId) {
    throw new HttpError(403, 'To konto ma dostęp tylko do swojego punktu.');
  }
}

function publicUser(row) {
  return {
    email: row.email,
    role: row.role,
    locationId: row.location_id ?? null,
    label: row.label ?? '',
    createdAt: row.created_at ?? null,
    createdBy: row.created_by ?? null,
    mustChange: Boolean(row.must_change),
    hasPassword: Boolean(row.password_hash),
  };
}

const CARD_COLUMNS = 'location_id, work_date, version, updated_at, payload';
const SCHEDULE_SELECT = `
  SELECT s.id, s.employee_id AS employeeId, e.name AS employeeName,
         e.role, e.phone, s.location_id AS locationId,
         s.work_date AS workDate, s.scheduled_start AS scheduledStart,
         s.vehicle_id AS vehicleId, v.registration, s.assigned_by AS assignedBy,
         s.revision, s.created_at AS createdAt, s.updated_at AS updatedAt
  FROM schedules s
  JOIN employees e ON e.id = s.employee_id
  LEFT JOIN vehicles v ON v.id = s.vehicle_id`;

/**
 * @param {object} options
 * @param {object} options.db adapter z src/db.mjs (schemat już utworzony)
 * @param {object|null} options.mailSender obiekt z metodą sendMail({to, subject, text}) albo null
 * @param {string} options.managerEmail odbiorca powiadomień
 * @param {boolean} options.liveEvents czy serwer obsługuje /api/events (SSE)
 * @param {(event: string, data: object) => void} [options.broadcast]
 * @param {(request: Request) => Promise<{email: string}|null>} options.resolveUser kto wysłał żądanie
 * @param {string[]} [options.ownerEmails] konta serwisu, które zawsze mają pełny dostęp
 */
export function createApi({
  db, mailSender = null, managerEmail, liveEvents = false, broadcast = () => {}, resolveUser, ownerEmails = [],
}) {
  if (!EMAIL_PATTERN.test(managerEmail || '')) throw new Error('MANAGER_EMAIL musi być prawidłowym adresem e-mail.');
  if (typeof resolveUser !== 'function') throw new Error('Brak sposobu ustalenia zalogowanego użytkownika.');
  const owners = new Set(ownerEmails.map((email) => email.trim().toLowerCase()).filter(Boolean));
  let seeded = null;
  const ensureSeeded = () => {
    seeded ??= seedDemoDirectory(db).catch((error) => {
      seeded = null;
      throw error;
    });
    return seeded;
  };

  async function startSession(request, loginName, lifetime, persistent = true) {
    const now = new Date();
    const token = randomToken();
    await db.batch([
      ['DELETE FROM sessions WHERE expires_at < ?', [now.toISOString()]],
      ['INSERT INTO sessions (token_hash, login, created_at, expires_at) VALUES (?, ?, ?, ?)',
        [await sha256(token), loginName, now.toISOString(), new Date(now.getTime() + lifetime).toISOString()]],
    ]);
    return withCookie(json(200, { ok: true }), sessionCookie(request, token, persistent ? lifetime : null));
  }

  const drivers = createDrivers({ db, HttpError, json, readJsonObject, startSession });

  async function getNotification(id) {
    return db.get(`
      SELECT id, schedule_id AS scheduleId, recipient, subject, body, status,
             attempts, last_error AS lastError, created_at AS createdAt, sent_at AS sentAt
      FROM notification_outbox WHERE id = ?`, id);
  }

  async function deliverNotification(id) {
    const notification = await getNotification(id);
    if (!notification || notification.status === 'sent') return notification;
    if (!mailSender) {
      await db.run("UPDATE notification_outbox SET status = 'pending', last_error = ? WHERE id = ?", SMTP_PENDING, id);
      return getNotification(id);
    }
    await db.run("UPDATE notification_outbox SET status = 'sending', attempts = attempts + 1, last_error = '' WHERE id = ?", id);
    try {
      await mailSender.sendMail({ to: notification.recipient, subject: notification.subject, text: notification.body });
      await db.run("UPDATE notification_outbox SET status = 'sent', sent_at = ?, last_error = '' WHERE id = ?", new Date().toISOString(), id);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Nieznany błąd wysyłki e-mail.';
      await db.run("UPDATE notification_outbox SET status = 'failed', last_error = ? WHERE id = ?", message.slice(0, 1000), id);
      console.error(`Nie udało się wysłać powiadomienia ${id}: ${message}`);
    }
    return getNotification(id);
  }

  async function deliverPending() {
    await db.run("UPDATE notification_outbox SET status = 'pending' WHERE status = 'sending'");
    if (!mailSender) return;
    const pending = await db.all("SELECT id FROM notification_outbox WHERE status = 'pending' ORDER BY created_at");
    for (const notification of pending) await deliverNotification(notification.id);
  }

  async function weekCards(weekStart) {
    const rows = await db.all(`
      SELECT ${CARD_COLUMNS} FROM cards WHERE work_date >= ? AND work_date <= ?
      ORDER BY work_date, location_id`, weekStart, weekEndDate(weekStart));
    return rows.map(parseCardRow);
  }

  async function latestApproval(weekStart) {
    return db.get(`
      SELECT id, approved_at, manager_name, source_hash, snapshot
      FROM payroll_approvals WHERE week_start = ? ORDER BY id DESC LIMIT 1`, weekStart);
  }

  async function currentUser(email) {
    if (owners.has(email)) return { email, role: 'serwis', locationId: null, label: 'Właściciel', owner: true };
    if (email.startsWith(DRIVER_PREFIX)) return drivers.driverUser(email);
    const row = await db.get('SELECT email, role, location_id, label, must_change, password_hash FROM users WHERE email = ?', email);
    return row ? { ...publicUser(row), owner: false } : null;
  }

  async function sessionLogin(request) {
    const token = readCookie(request, SESSION_COOKIE);
    if (!token) return null;
    const row = await db.get('SELECT login, expires_at FROM sessions WHERE token_hash = ?', await sha256(token));
    if (!row || row.expires_at < new Date().toISOString()) return null;
    return row.login;
  }

  async function login(request) {
    const body = await readJsonObject(request);
    const loginName = typeof body.login === 'string' ? body.login.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const now = new Date();
    const row = loginName ? await db.get(
      'SELECT email, password_hash, failed_logins, locked_until FROM users WHERE email = ?', loginName) : null;
    if (row?.locked_until && row.locked_until > now.toISOString()) {
      throw new HttpError(429, 'Za dużo nieudanych prób. Spróbuj ponownie za kilkanaście minut.');
    }
    const ok = row?.password_hash ? await verifyPassword(password, row.password_hash) : false;
    if (!ok) {
      if (row) {
        const failed = Number(row.failed_logins) + 1;
        await db.run('UPDATE users SET failed_logins = ?, locked_until = ? WHERE email = ?',
          failed >= MAX_FAILED_LOGINS ? 0 : failed,
          failed >= MAX_FAILED_LOGINS ? new Date(now.getTime() + LOCK_MS).toISOString() : null,
          loginName);
      }
      throw new HttpError(401, 'Nieprawidłowy login lub hasło.');
    }
    const remember = body.remember === true;
    await db.run('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE email = ?', loginName);
    return startSession(request, loginName, remember ? SESSION_LONG_MS : SESSION_SHORT_MS, remember);
  }

  async function logout(request) {
    const token = readCookie(request, SESSION_COOKIE);
    if (token) await db.run('DELETE FROM sessions WHERE token_hash = ?', await sha256(token));
    return withCookie(json(200, { ok: true }), sessionCookie(request, '', 0));
  }

  async function changePassword(request, user) {
    if (user.owner) throw new HttpError(409, 'Konto właściciela loguje się przez Cloudflare Access.');
    const body = await readJsonObject(request);
    const row = await db.get('SELECT password_hash FROM users WHERE email = ?', user.email);
    if (!row?.password_hash || !await verifyPassword(String(body.current ?? ''), row.password_hash)) {
      throw new HttpError(400, 'Obecne hasło jest nieprawidłowe.');
    }
    const next = validNewPassword(body.password);
    if (next === body.current) throw new HttpError(400, 'Nowe hasło musi się różnić od obecnego.');
    const token = readCookie(request, SESSION_COOKIE);
    await db.batch([
      ['UPDATE users SET password_hash = ?, must_change = 0 WHERE email = ?', [await hashPassword(next), user.email]],
      // wylogowanie z innych urządzeń, bieżąca sesja zostaje
      ['DELETE FROM sessions WHERE login = ? AND token_hash != ?', [user.email, token ? await sha256(token) : '']],
    ]);
    return json(200, { ok: true });
  }

  async function route(request, url, user) {
    const { pathname } = url;
    const method = request.method;

    if (method === 'GET' && pathname === '/api/config') {
      return json(200, {
        user,
        roles: ROLES,
        locations: user.role === 'punkt' ? LOCATIONS.filter((location) => location.id === user.locationId) : LOCATIONS,
        vehicles: await db.all('SELECT id, registration, fuel FROM vehicles ORDER BY id'),
        employees: await db.all('SELECT id, name, role, phone FROM employees ORDER BY role, name'),
        managerEmail,
        emailConfigured: Boolean(mailSender),
        liveEvents,
        directoryType: 'demo',
        serverTime: new Date().toISOString(),
      });
    }

    const employeePath = pathname.match(/^\/api\/employees\/([^/]+)$/);
    if (employeePath && method === 'PUT') {
      requireOffice(user);
      const employeeId = decodeURIComponent(employeePath[1]);
      const body = await readJsonObject(request);
      if (body.phone !== undefined && typeof body.phone !== 'string') throw new HttpError(400, 'Numer telefonu musi być tekstem.');
      const phone = body.phone?.trim() || '';
      if (phone && !/^\+?[0-9 ()-]{6,24}$/.test(phone)) {
        throw new HttpError(400, 'Wpisz prawidłowy numer telefonu albo pozostaw pole puste.');
      }
      const result = await db.run('UPDATE employees SET phone = ? WHERE id = ?', phone, employeeId);
      if (!result.changes) throw new HttpError(404, 'Nie znaleziono pracownika.');
      const employee = await db.get('SELECT id, name, role, phone FROM employees WHERE id = ?', employeeId);
      broadcast('directory-updated', { employeeId });
      return json(200, { employee });
    }

    if (pathname === '/api/schedules' && method === 'GET') {
      const fromDate = url.searchParams.get('from') || '';
      const toDate = url.searchParams.get('to') || fromDate;
      let locationId = url.searchParams.get('locationId');
      if (user.role === 'punkt') {
        if (locationId) requireLocation(user, locationId);
        locationId = user.locationId;
      }
      if (!validDate(fromDate) || !validDate(toDate) || toDate < fromDate) {
        throw new HttpError(400, 'Podaj prawidłowy zakres dat grafiku.');
      }
      if (locationId && !LOCATIONS.some((location) => location.id === locationId)) {
        throw new HttpError(400, 'Nieznany punkt gastronomiczny.');
      }
      const rows = await db.all(`${SCHEDULE_SELECT}
        WHERE s.work_date >= ? AND s.work_date <= ? AND (? IS NULL OR s.location_id = ?)
        ORDER BY s.work_date, s.location_id, s.scheduled_start, e.role, e.name`,
      fromDate, toDate, locationId, locationId);
      return json(200, rows.map((row) => ({
        ...row,
        locationName: LOCATIONS.find((location) => location.id === row.locationId)?.name ?? row.locationId,
      })));
    }

    if (pathname === '/api/schedules' && method === 'POST') {
      requireOffice(user);
      const body = await readJsonObject(request);
      const employeeId = typeof body.employeeId === 'string' ? body.employeeId : '';
      const locationId = typeof body.locationId === 'string' ? body.locationId : '';
      const workDate = typeof body.workDate === 'string' ? body.workDate : '';
      const scheduledStart = typeof body.scheduledStart === 'string' ? body.scheduledStart : '';
      const vehicleId = typeof body.vehicleId === 'string' && body.vehicleId ? body.vehicleId : null;
      const managerName = typeof body.managerName === 'string' ? body.managerName.trim() : '';
      if (!employeeId) throw new HttpError(400, 'Wybierz pracownika.');
      const location = LOCATIONS.find((item) => item.id === locationId);
      if (!location) throw new HttpError(400, 'Wybierz prawidłowy punkt.');
      if (!validDate(workDate)) throw new HttpError(400, 'Wybierz prawidłową datę pracy.');
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(scheduledStart)) throw new HttpError(400, 'Godzina planowana musi mieć format 24-godzinny GG:MM.');
      if (!managerName || managerName.length > 120) throw new HttpError(400, 'Podaj imię i nazwisko osoby układającej grafik.');
      const employee = await db.get('SELECT id, name, role, phone FROM employees WHERE id = ?', employeeId);
      if (!employee) throw new HttpError(404, 'Nie znaleziono pracownika.');
      if (vehicleId && employee.role !== 'kierowca') throw new HttpError(400, 'Samochód można przypisać tylko kierowcy.');
      const vehicle = vehicleId ? await db.get('SELECT id, registration FROM vehicles WHERE id = ?', vehicleId) : null;
      if (vehicleId && !vehicle) throw new HttpError(400, 'Nie znaleziono samochodu.');

      const existing = await db.get(`
        SELECT id, location_id AS locationId, scheduled_start AS scheduledStart,
               vehicle_id AS vehicleId, assigned_by AS assignedBy, revision
        FROM schedules WHERE employee_id = ? AND work_date = ?`, employeeId, workDate);
      if (existing?.locationId === locationId && existing.scheduledStart === scheduledStart
          && existing.vehicleId === vehicleId) {
        return json(200, { schedule: existing, notification: null, unchanged: true });
      }
      if (vehicleId) {
        const taken = await db.get(`
          SELECT employee_id FROM schedules WHERE work_date = ? AND vehicle_id = ? AND employee_id != ?`,
        workDate, vehicleId, employeeId);
        if (taken) throw new HttpError(409, 'To auto jest już przypisane innej osobie tego dnia.');
      }

      const now = new Date().toISOString();
      const scheduleId = existing?.id || crypto.randomUUID();
      const notificationId = crypto.randomUUID();
      const subject = `${existing ? 'Aktualizacja' : 'Nowy grafik'}: ${employee.name} · ${workDate}`;
      const bodyText = [
        existing ? 'Zaktualizowano zaplanowaną zmianę.' : 'Dodano nową zmianę do grafiku.',
        `Pracownik: ${employee.name} (${employee.role})`,
        `Telefon: ${employee.phone || 'nieuzupełniony'}`,
        `Punkt: ${location.name}`,
        `Data: ${workDate}`,
        `Planowane wejście: ${scheduledStart}`,
        `Samochód: ${vehicle ? `${vehicle.id.replace('-', ' ').toUpperCase()} · ${vehicle.registration}` : 'bez przypisanego auta'}`,
        `Ustawił(a): ${managerName}`,
      ].join('\n');
      try {
        await db.batch([
          [`INSERT INTO schedules
              (id, employee_id, location_id, work_date, scheduled_start, vehicle_id,
               assigned_by, revision, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
            ON CONFLICT(employee_id, work_date) DO UPDATE SET
              location_id = excluded.location_id,
              scheduled_start = excluded.scheduled_start,
              vehicle_id = excluded.vehicle_id,
              assigned_by = excluded.assigned_by,
              revision = schedules.revision + 1,
              updated_at = excluded.updated_at`,
          [scheduleId, employeeId, locationId, workDate, scheduledStart, vehicleId, managerName, now, now]],
          [`INSERT INTO notification_outbox
              (id, schedule_id, recipient, subject, body, status, last_error, created_at)
            VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
          [notificationId, scheduleId, managerEmail, subject, bodyText, mailSender ? '' : SMTP_PENDING, now]],
        ]);
      } catch (error) {
        if (isUniqueViolation(error)) throw new HttpError(409, 'To auto jest już przypisane innej osobie tego dnia.');
        throw error;
      }
      const notification = await deliverNotification(notificationId);
      const schedule = await db.get(`${SCHEDULE_SELECT} WHERE s.id = ?`, scheduleId);
      broadcast('schedule-updated', { id: schedule.id, employeeId, locationId, workDate });
      return json(existing ? 200 : 201, { schedule, notification });
    }

    if (pathname === '/api/notifications' && method === 'GET') {
      requireOffice(user);
      return json(200, await db.all(`
        SELECT id, schedule_id AS scheduleId, recipient, subject, status,
               attempts, last_error AS lastError, created_at AS createdAt, sent_at AS sentAt
        FROM notification_outbox ORDER BY created_at DESC LIMIT 100`));
    }

    const retryPath = pathname.match(/^\/api\/notifications\/([^/]+)\/retry$/);
    if (retryPath && method === 'POST') {
      requireOffice(user);
      if (!mailSender) throw new HttpError(503, 'Wysyłka e-mail nie jest skonfigurowana na serwerze.');
      const notification = await deliverNotification(decodeURIComponent(retryPath[1]));
      if (!notification) throw new HttpError(404, 'Nie znaleziono powiadomienia.');
      if (notification.status === 'failed') throw new HttpError(502, notification.lastError);
      return json(200, { notification });
    }

    if (pathname === '/api/payroll-approvals' && method === 'GET') {
      // Stan zatwierdzenia widzą też punkty (tylko odczyt) — trafia na ich wydruki kwitków.
      const weekStart = url.searchParams.get('from') || '';
      if (!validWeekStart(weekStart)) throw new HttpError(400, 'Początek tygodnia musi być poniedziałkiem.');
      const latest = await latestApproval(weekStart);
      let approval = null;
      if (latest) {
        const currentHash = await hashCardRecords(await weekCards(weekStart));
        approval = {
          id: Number(latest.id),
          weekStart,
          weekEnd: weekEndDate(weekStart),
          managerName: latest.manager_name,
          approvedAt: latest.approved_at,
          isCurrent: currentHash === latest.source_hash,
          snapshot: JSON.parse(latest.snapshot),
        };
      }
      return json(200, { approval });
    }

    if (pathname === '/api/payroll-approvals' && method === 'POST') {
      requireOffice(user);
      const body = await readJsonObject(request);
      const weekStart = body.weekStart;
      const managerName = typeof body.managerName === 'string' ? body.managerName.trim() : '';
      if (!validWeekStart(weekStart)) throw new HttpError(400, 'Początek tygodnia musi być poniedziałkiem.');
      if (!managerName || managerName.length > 120) throw new HttpError(400, 'Podaj imię i nazwisko menadżera zatwierdzającego.');
      const records = await weekCards(weekStart);
      if (!records.length) throw new HttpError(409, 'Brak kart w wybranym tygodniu.');
      for (const record of records) {
        if (record.card.status !== 'closed') throw new HttpError(409, `Karta ${record.locationId} z ${record.workDate} nie jest zamknięta.`);
        if (record.card.workers.some((worker) => !worker.checkOut)) {
          throw new HttpError(409, `Na karcie ${record.locationId} z ${record.workDate} są pracownicy bez godziny wyjścia.`);
        }
      }
      const sourceHash = await hashCardRecords(records);
      const previous = await latestApproval(weekStart);
      if (previous?.source_hash === sourceHash) throw new HttpError(409, 'Ta wersja tygodniówki jest już zatwierdzona.');
      const report = buildWeeklyReport(records.map((record) => record.card));
      const snapshot = {
        cardCount: records.length,
        employeeCount: report.length,
        totalHours: roundMoney(report.reduce((sum, worker) => sum + worker.hours, 0)),
        totalAmount: roundMoney(report.reduce((sum, worker) => sum + worker.amount, 0)),
        employees: report,
      };
      const approvedAt = new Date().toISOString();
      const weekEnd = weekEndDate(weekStart);
      const inserted = await db.run(`
        INSERT INTO payroll_approvals (week_start, week_end, approved_at, manager_name, source_hash, snapshot)
        VALUES (?, ?, ?, ?, ?, ?)`, weekStart, weekEnd, approvedAt, managerName, sourceHash, JSON.stringify(snapshot));
      return json(201, {
        approval: { id: inserted.lastRowId, weekStart, weekEnd, managerName, approvedAt, isCurrent: true, snapshot },
      });
    }

    if (pathname === '/api/payouts' && method === 'GET') {
      requireOffice(user);
      const weekStart = url.searchParams.get('from') || '';
      if (!validWeekStart(weekStart)) throw new HttpError(400, 'Początek tygodnia musi być poniedziałkiem.');
      return json(200, await db.all(`
        SELECT id, week_start AS weekStart, employee_key AS employeeKey, employee_name AS employeeName, role, amount,
               payment_method AS paymentMethod, paid_at AS paidAt, manager_name AS managerName, approval_id AS approvalId
        FROM payouts WHERE week_start = ? ORDER BY employee_name`, weekStart));
    }

    if (pathname === '/api/payouts' && method === 'POST') {
      requireOffice(user);
      const body = await readJsonObject(request);
      const weekStart = body.weekStart;
      const managerName = typeof body.managerName === 'string' ? body.managerName.trim() : '';
      const key = typeof body.employeeKey === 'string' ? body.employeeKey : '';
      const paymentMethod = body.paymentMethod;
      if (!validWeekStart(weekStart)) throw new HttpError(400, 'Początek tygodnia musi być poniedziałkiem.');
      if (!managerName || managerName.length > 120) throw new HttpError(400, 'Podaj imię i nazwisko menadżera realizującego wypłatę.');
      if (!key || key.length > 200) throw new HttpError(400, 'Nieprawidłowy identyfikator pracownika.');
      if (!['gotowka', 'przelew'].includes(paymentMethod)) throw new HttpError(400, 'Nieprawidłowa forma wypłaty.');

      const approval = await latestApproval(weekStart);
      if (!approval || approval.source_hash !== await hashCardRecords(await weekCards(weekStart))) {
        throw new HttpError(409, 'Najpierw zatwierdź aktualną wersję tygodniówki.');
      }
      const employee = JSON.parse(approval.snapshot).employees.find((item) => employeeKey(item) === key);
      if (!employee) throw new HttpError(404, 'Pracownik nie występuje w zatwierdzonej tygodniówce.');
      const paidAt = new Date().toISOString();
      let inserted;
      try {
        inserted = await db.run(`
          INSERT INTO payouts
            (week_start, employee_key, employee_name, role, amount, payment_method, paid_at, manager_name, approval_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        weekStart, key, employee.name, employee.role, employee.amount, paymentMethod, paidAt, managerName, approval.id);
      } catch (error) {
        if (isUniqueViolation(error)) throw new HttpError(409, 'Wypłata dla tego pracownika jest już zarejestrowana.');
        throw error;
      }
      return json(201, {
        payout: {
          id: inserted.lastRowId,
          weekStart,
          employeeKey: key,
          employeeName: employee.name,
          role: employee.role,
          amount: employee.amount,
          paymentMethod,
          paidAt,
          managerName,
          approvalId: Number(approval.id),
        },
      });
    }

    if (method === 'GET' && pathname === '/api/cards') {
      const fromDate = url.searchParams.get('from');
      const toDate = url.searchParams.get('to');
      const rows = fromDate && toDate
        ? await db.all(`SELECT ${CARD_COLUMNS} FROM cards WHERE work_date >= ? AND work_date <= ? ORDER BY work_date, location_id`, fromDate, toDate)
        : await db.all(`SELECT ${CARD_COLUMNS} FROM cards ORDER BY work_date DESC, location_id`);
      return json(200, rows
        .filter((row) => user.role !== 'punkt' || row.location_id === user.locationId)
        .map(parseCardRow));
    }

    const cardPath = pathname.match(/^\/api\/cards\/([^/]+)\/(\d{4}-\d{2}-\d{2})$/);
    if (cardPath && method === 'GET') {
      requireLocation(user, decodeURIComponent(cardPath[1]));
      const row = await db.get(`SELECT ${CARD_COLUMNS} FROM cards WHERE location_id = ? AND work_date = ?`,
        decodeURIComponent(cardPath[1]), cardPath[2]);
      if (!row) return json(404, { error: 'Nie znaleziono Karty Dnia.' });
      return json(200, parseCardRow(row));
    }

    // Ponowne otwarcie zamkniętego dnia: biuro otwiera od razu, punkt wysyła prośbę do akceptacji.
    const reopenPath = pathname.match(/^\/api\/cards\/([^/]+)\/(\d{4}-\d{2}-\d{2})\/(reopen|reopen-request|reopen-reject)$/);
    if (reopenPath && method === 'POST') {
      const locationId = decodeURIComponent(reopenPath[1]);
      const workDate = reopenPath[2];
      const action = reopenPath[3];
      requireLocation(user, locationId);
      if (action !== 'reopen-request') requireOffice(user);
      const body = await readJsonObject(request).catch(() => ({}));
      const row = await db.get(`SELECT ${CARD_COLUMNS} FROM cards WHERE location_id = ? AND work_date = ?`, locationId, workDate);
      if (!row) throw new HttpError(404, 'Nie znaleziono Karty Dnia.');
      const record = parseCardRow(row);
      const card = record.card;
      if (card.status !== 'closed') throw new HttpError(409, 'Ta karta jest już otwarta.');
      const now = new Date().toISOString();
      const who = user.label || user.email;
      if (action === 'reopen-request') {
        const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';
        if (!reason) throw new HttpError(400, 'Napisz, dlaczego dzień trzeba otworzyć ponownie.');
        card.reopenRequest = { requestedAt: now, requestedBy: who, reason };
      } else if (action === 'reopen-reject') {
        if (!card.reopenRequest) throw new HttpError(409, 'Brak prośby o ponowne otwarcie.');
        card.reopenHistory = [...(card.reopenHistory ?? []), { ...card.reopenRequest, decidedAt: now, decidedBy: who, accepted: false }];
        delete card.reopenRequest;
      } else {
        card.reopenHistory = [...(card.reopenHistory ?? []), {
          ...(card.reopenRequest ?? { requestedAt: now, requestedBy: who, reason: typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '' }),
          decidedAt: now, decidedBy: who, accepted: true, closedAt: card.closedAt,
        }];
        delete card.reopenRequest;
        card.status = 'open';
        card.closedAt = null;
      }
      const version = record.version + 1;
      const payload = JSON.stringify(card);
      const [result] = await db.batch([
        [`UPDATE cards SET version = ?, updated_at = ?, payload = ? WHERE location_id = ? AND work_date = ? AND version = ?`,
          [version, now, payload, locationId, workDate, record.version]],
        [`INSERT INTO card_events (location_id, work_date, version, occurred_at, payload)
          SELECT location_id, work_date, version, updated_at, payload FROM cards
          WHERE location_id = ? AND work_date = ? AND version = ? AND updated_at = ?`,
        [locationId, workDate, version, now]],
      ]);
      if (!result.changes) throw new HttpError(409, 'Karta zmieniła się w międzyczasie — odśwież i spróbuj ponownie.');
      broadcast('card-updated', { id: record.id, locationId, workDate, version, updatedAt: now });
      return json(200, { id: record.id, locationId, workDate, version, updatedAt: now, card });
    }

    if (pathname === '/api/reopen-requests' && method === 'GET') {
      requireOffice(user);
      const rows = await db.all(`SELECT ${CARD_COLUMNS} FROM cards WHERE json_extract(payload, '$.reopenRequest') IS NOT NULL ORDER BY work_date, location_id`);
      return json(200, rows.map(parseCardRow).map((record) => ({
        locationId: record.locationId, workDate: record.workDate, ...record.card.reopenRequest,
      })));
    }

    if (cardPath && method === 'PUT') {
      const locationId = decodeURIComponent(cardPath[1]);
      requireLocation(user, locationId);
      const workDate = cardPath[2];
      const body = await readJsonObject(request);
      if (user.role === 'punkt') {
        // Zamkniętej karty punkt nie zmienia — tylko przez prośbę o ponowne otwarcie.
        const existing = await db.get('SELECT payload FROM cards WHERE location_id = ? AND work_date = ?', locationId, workDate);
        if (existing && JSON.parse(existing.payload).status === 'closed') {
          throw new HttpError(409, 'Ten dzień jest zamknięty. Poproś biuro o ponowne otwarcie.');
        }
      }
      if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 0) {
        throw new HttpError(400, 'Brak prawidłowej wersji bazowej karty.');
      }
      const validationError = validateCard(body.card, locationId, workDate);
      if (validationError) throw new HttpError(400, validationError);

      // Zapis warunkowy: tylko gdy wersja na serwerze == expectedVersion (optimistic locking).
      // Zdarzenie dopisuje się w tej samej transakcji i tylko, jeśli karta faktycznie się zmieniła.
      const version = body.expectedVersion + 1;
      const updatedAt = new Date().toISOString();
      const payload = JSON.stringify(body.card);
      const write = body.expectedVersion === 0
        ? [`INSERT INTO cards (location_id, work_date, version, updated_at, payload)
            VALUES (?, ?, 1, ?, ?) ON CONFLICT(location_id, work_date) DO NOTHING`,
        [locationId, workDate, updatedAt, payload]]
        : [`UPDATE cards SET version = ?, updated_at = ?, payload = ?
            WHERE location_id = ? AND work_date = ? AND version = ?`,
        [version, updatedAt, payload, locationId, workDate, body.expectedVersion]];
      const [result] = await db.batch([
        write,
        [`INSERT INTO card_events (location_id, work_date, version, occurred_at, payload)
          SELECT location_id, work_date, version, updated_at, payload FROM cards
          WHERE location_id = ? AND work_date = ? AND version = ? AND updated_at = ?`,
        [locationId, workDate, version, updatedAt]],
      ]);
      if (!result.changes) {
        const latest = await db.get(`SELECT ${CARD_COLUMNS} FROM cards WHERE location_id = ? AND work_date = ?`, locationId, workDate);
        return json(409, {
          error: 'Karta została zmieniona na innym urządzeniu. Wymagana jest ręczna weryfikacja.',
          current: latest ? parseCardRow(latest) : null,
        });
      }
      const saved = { id: `${locationId}:${workDate}`, locationId, workDate, version, updatedAt, card: body.card };
      broadcast('card-updated', { id: saved.id, locationId, workDate, version, updatedAt });
      return json(200, saved);
    }

    if (pathname === '/api/users' && method === 'GET') {
      requireService(user);
      const rows = await db.all('SELECT email, role, location_id, label, created_at, created_by, must_change, password_hash FROM users ORDER BY role, location_id, email');
      return json(200, {
        owners: [...owners],
        users: rows.map(publicUser),
      });
    }

    const userPath = pathname.match(/^\/api\/users\/([^/]+)$/);
    if (userPath && method === 'PUT') {
      requireService(user);
      const email = decodeURIComponent(userPath[1]).trim().toLowerCase();
      const body = await readJsonObject(request);
      if (!LOGIN_PATTERN.test(email)) {
        throw new HttpError(400, 'Login: 3–64 znaki, małe litery, cyfry oraz . _ - @ + (np. piatkowo albo adres e-mail).');
      }
      if (owners.has(email)) throw new HttpError(409, 'To konto właściciela — ma stały dostęp serwisu.');
      if (!Object.hasOwn(ROLES, body.role)) throw new HttpError(400, 'Wybierz rolę: punkt, menadżer, szef albo serwis.');
      const locationId = body.role === 'punkt' ? body.locationId : null;
      if (body.role === 'punkt' && !LOCATIONS.some((location) => location.id === locationId)) {
        throw new HttpError(400, 'Konto punktu musi mieć wybrany punkt.');
      }
      const label = typeof body.label === 'string' ? body.label.trim().slice(0, 120) : '';
      const statements = [[`
        INSERT INTO users (email, role, location_id, label, created_at, created_by)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(email) DO UPDATE SET role = excluded.role, location_id = excluded.location_id, label = excluded.label`,
      [email, body.role, locationId, label, new Date().toISOString(), user.email]]];
      if (body.password !== undefined && body.password !== '') {
        // Hasło ustawione przez szefa/serwis jest tymczasowe: przy logowaniu trzeba je zmienić.
        const passwordHash = await hashPassword(validNewPassword(body.password));
        statements.push(
          ['UPDATE users SET password_hash = ?, must_change = 1, failed_logins = 0, locked_until = NULL WHERE email = ?', [passwordHash, email]],
          ['DELETE FROM sessions WHERE login = ?', [email]],
        );
      }
      await db.batch(statements);
      const row = await db.get('SELECT email, role, location_id, label, created_at, created_by, must_change, password_hash FROM users WHERE email = ?', email);
      return json(200, { user: publicUser(row) });
    }

    if (userPath && method === 'DELETE') {
      requireService(user);
      const email = decodeURIComponent(userPath[1]).trim().toLowerCase();
      if (email === user.email) throw new HttpError(409, 'Nie można usunąć własnego konta.');
      const [result] = await db.batch([
        ['DELETE FROM users WHERE email = ?', [email]],
        ['DELETE FROM sessions WHERE login = ?', [email]],
      ]);
      if (!result.changes) throw new HttpError(404, 'Nie znaleziono konta.');
      return json(200, { deleted: email });
    }

    const driverResponse = await drivers.staffRoute(request, url, user, { isOffice: isOffice(user) });
    if (driverResponse) return driverResponse;

    throw new HttpError(404, 'Nieznany endpoint API.');
  }

  async function driverRoute(request, url, user) {
    if (request.method === 'GET' && url.pathname === '/api/config') {
      return json(200, {
        user,
        roles: ROLES,
        locations: LOCATIONS,
        vehicles: await db.all('SELECT id, registration, fuel FROM vehicles ORDER BY id'),
        employees: [],
        emailConfigured: Boolean(mailSender),
        liveEvents: false,
        serverTime: new Date().toISOString(),
      });
    }
    const response = await drivers.driverRoute(request, url, user);
    if (response) return response;
    throw new HttpError(403, 'Konto kierowcy ma dostęp tylko do karty kierowcy.');
  }

  return {
    deliverPending,
    ensureSeeded,
    /** Obsługuje żądanie /api/*. */
    async handle(request) {
      try {
        const url = new URL(request.url);
        if (request.method === 'GET' && url.pathname === '/api/health') {
          return json(200, { ok: true, serverTime: new Date().toISOString() });
        }
        if (request.method === 'POST' && url.pathname === '/api/login') return await login(request);
        if (request.method === 'POST' && url.pathname === '/api/logout') return await logout(request);
        if (request.method === 'POST' && url.pathname === '/api/login-link/use') return await drivers.useLink(request);
        const session = await sessionLogin(request);
        const identity = session ? { email: session } : await resolveUser(request);
        if (!identity?.email) return json(401, { error: 'Zaloguj się.', code: 'login' });
        const email = identity.email.trim().toLowerCase();
        const user = await currentUser(email);
        if (!user) {
          return json(403, {
            error: `Konto ${email} nie ma jeszcze przypisanej roli. Poproś serwis o dodanie go w panelu „Konta”.`,
            email,
            code: 'no-role',
          });
        }
        user.viaSession = Boolean(session);
        if (user.role === 'kierowca') {
          await ensureSeeded();
          return await driverRoute(request, url, user);
        }
        if (request.method === 'POST' && url.pathname === '/api/password') return await changePassword(request, user);
        if (user.mustChange && user.viaSession && url.pathname !== '/api/config') {
          return json(403, { error: 'Najpierw zmień hasło tymczasowe.', code: 'must-change' });
        }
        await ensureSeeded();
        return await route(request, url, user);
      } catch (error) {
        const status = error instanceof HttpError ? error.status : 500;
        if (status === 500) console.error(error);
        return json(status, { error: status === 500 ? 'Wystąpił błąd serwera.' : error.message });
      }
    },
  };
}

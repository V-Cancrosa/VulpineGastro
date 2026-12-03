import { createServer as createHttpServer } from 'node:http';
import { createReadStream, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer as createHttpsServer } from 'node:https';
import { createHash, randomUUID } from 'node:crypto';
import { extname, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { seedDemoDirectory } from './demo-directory.mjs';
import { createEmailSender } from './email.mjs';
import { buildWeeklyReport, LOCATIONS, roundMoney, validateCard } from './domain.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_PUBLIC_DIR = resolve(ROOT, 'public');
const MIME_TYPES = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.ico', 'image/x-icon'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.webmanifest', 'application/manifest+json; charset=utf-8'],
]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(response, status, value) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(value));
}

async function readJsonObject(request, message = 'Treść żądania musi być obiektem JSON.') {
  const body = await readJson(request);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, message);
  return body;
}

async function readJson(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 1_000_000) throw new HttpError(413, 'Żądanie przekracza limit 1 MB.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Nieprawidłowy JSON.');
  }
}

function parseCardRow(row) {
  return {
    id: `${row.location_id}:${row.work_date}`,
    locationId: row.location_id,
    workDate: row.work_date,
    version: row.version,
    updatedAt: row.updated_at,
    card: JSON.parse(row.payload),
  };
}

function validWeekStart(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value && date.getUTCDay() === 1;
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function weekEndDate(start) {
  const date = new Date(`${start}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 6);
  return date.toISOString().slice(0, 10);
}

async function deliverNotification(db, mailSender, notificationId) {
  const getNotification = () => db.prepare(`
    SELECT id, schedule_id AS scheduleId, recipient, subject, body, status,
           attempts, last_error AS lastError, created_at AS createdAt, sent_at AS sentAt
    FROM notification_outbox WHERE id = ?
  `).get(notificationId);
  let notification = getNotification();
  if (!notification || notification.status === 'sent') return notification;
  if (!mailSender) {
    db.prepare(`
      UPDATE notification_outbox
      SET status = 'pending', last_error = ?
      WHERE id = ?
    `).run('SMTP nie skonfigurowany; wiadomość oczekuje w kolejce.', notificationId);
    return getNotification();
  }
  db.prepare(`
    UPDATE notification_outbox
    SET status = 'sending', attempts = attempts + 1, last_error = ''
    WHERE id = ?
  `).run(notificationId);
  try {
    await mailSender.sendMail({
      to: notification.recipient,
      subject: notification.subject,
      text: notification.body,
    });
    db.prepare(`
      UPDATE notification_outbox
      SET status = 'sent', sent_at = ?, last_error = ''
      WHERE id = ?
    `).run(new Date().toISOString(), notificationId);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Nieznany błąd wysyłki e-mail.';
    db.prepare(`
      UPDATE notification_outbox
      SET status = 'failed', last_error = ?
      WHERE id = ?
    `).run(message.slice(0, 1000), notificationId);
    console.error(`Nie udało się wysłać powiadomienia ${notificationId}: ${message}`);
  }
  notification = getNotification();
  return notification;
}

function hashCardRecords(records) {
  const sources = records.map((record) => ({
    locationId: record.locationId,
    workDate: record.workDate,
    version: record.version,
    card: record.card,
  }));
  return createHash('sha256').update(JSON.stringify(sources)).digest('hex');
}

function employeeKey(employee) {
  return employee.employeeId?.trim()
    || `${employee.role}:${employee.name.trim().toLocaleLowerCase('pl-PL')}`;
}

function serveStatic(request, response, publicDir) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  } catch {
    throw new HttpError(400, 'Nieprawidłowa ścieżka.');
  }
  const relativePath = pathname === '/' ? 'index.html' : pathname.slice(1);
  const filePath = resolve(publicDir, relativePath);
  if (!filePath.startsWith(`${publicDir}${sep}`) || !existsSync(filePath)) {
    throw new HttpError(404, 'Nie znaleziono pliku.');
  }
  response.writeHead(200, {
    'Content-Type': MIME_TYPES.get(extname(filePath)) ?? 'application/octet-stream',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  createReadStream(filePath).pipe(response);
}

export function createAppServer({
  dbPath = process.env.VULPINE_DB_PATH || resolve(ROOT, 'data', 'vulpine.sqlite'),
  publicDir = DEFAULT_PUBLIC_DIR,
  mailSender = createEmailSender(),
  managerEmail = process.env.MANAGER_EMAIL || 'vulpescancrosa@gmail.com',
} = {}) {
  const tlsKeyFile = process.env.TLS_KEY_FILE;
  const tlsCertFile = process.env.TLS_CERT_FILE;
  if (Boolean(tlsKeyFile) !== Boolean(tlsCertFile)) {
    throw new Error('Skonfiguruj jednocześnie TLS_KEY_FILE i TLS_CERT_FILE.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(managerEmail)) throw new Error('MANAGER_EMAIL musi być prawidłowym adresem e-mail.');
  if (dbPath !== ':memory:') mkdirSync(resolve(dbPath, '..'), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS cards (
      location_id TEXT NOT NULL,
      work_date TEXT NOT NULL,
      version INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY (location_id, work_date)
    );
    CREATE TABLE IF NOT EXISTS card_events (
      id INTEGER PRIMARY KEY,
      location_id TEXT NOT NULL,
      work_date TEXT NOT NULL,
      version INTEGER NOT NULL,
      occurred_at TEXT NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS payroll_approvals (
      id INTEGER PRIMARY KEY,
      week_start TEXT NOT NULL,
      week_end TEXT NOT NULL,
      approved_at TEXT NOT NULL,
      manager_name TEXT NOT NULL,
      source_hash TEXT NOT NULL,
      snapshot TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS payroll_approvals_week
      ON payroll_approvals (week_start, id);
    CREATE TABLE IF NOT EXISTS schedules (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL REFERENCES employees(id),
      location_id TEXT NOT NULL,
      work_date TEXT NOT NULL,
      scheduled_start TEXT NOT NULL,
      vehicle_id TEXT REFERENCES vehicles(id),
      assigned_by TEXT NOT NULL,
      revision INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (employee_id, work_date)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS schedules_vehicle_day_unique
      ON schedules (vehicle_id, work_date) WHERE vehicle_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS notification_outbox (
      id TEXT PRIMARY KEY,
      schedule_id TEXT NOT NULL REFERENCES schedules(id),
      recipient TEXT NOT NULL,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      sent_at TEXT
    );
    CREATE TABLE IF NOT EXISTS payouts (
      id INTEGER PRIMARY KEY,
      week_start TEXT NOT NULL,
      employee_key TEXT NOT NULL,
      employee_name TEXT NOT NULL,
      role TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_method TEXT NOT NULL,
      paid_at TEXT NOT NULL,
      manager_name TEXT NOT NULL,
      approval_id INTEGER NOT NULL,
      UNIQUE (week_start, employee_key)
    );
  `);
  seedDemoDirectory(db);

  const clients = new Set();
  db.prepare("UPDATE notification_outbox SET status = 'pending' WHERE status = 'sending'").run();
  if (mailSender) {
    const pending = db.prepare("SELECT id FROM notification_outbox WHERE status = 'pending' ORDER BY created_at").all();
    for (const notification of pending) void deliverNotification(db, mailSender, notification.id);
  }
  const handler = async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (request.method === 'GET' && url.pathname === '/api/health') {
        sendJson(response, 200, { ok: true, serverTime: new Date().toISOString() });
        return;
      }

      if (request.method === 'GET' && url.pathname === '/api/config') {
        sendJson(response, 200, {
          locations: LOCATIONS,
          vehicles: db.prepare('SELECT id, registration, fuel FROM vehicles ORDER BY id').all(),
          employees: db.prepare('SELECT id, name, role, phone FROM employees ORDER BY role, name').all(),
          managerEmail,
          emailConfigured: Boolean(mailSender),
          directoryType: 'demo',
          serverTime: new Date().toISOString(),
        });
        return;
      }

      const employeePath = url.pathname.match(/^\/api\/employees\/([^/]+)$/);
      if (employeePath && request.method === 'PUT') {
        const employeeId = decodeURIComponent(employeePath[1]);
        const body = await readJson(request);
        if (!body || typeof body !== 'object' || Array.isArray(body)
            || (body.phone !== undefined && typeof body.phone !== 'string')) {
          throw new HttpError(400, 'Numer telefonu musi być tekstem.');
        }
        const phone = body.phone?.trim() || '';
        if (phone && !/^\+?[0-9 ()-]{6,24}$/.test(phone)) {
          throw new HttpError(400, 'Wpisz prawidłowy numer telefonu albo pozostaw pole puste.');
        }
        const result = db.prepare('UPDATE employees SET phone = ? WHERE id = ?').run(phone, employeeId);
        if (!result.changes) throw new HttpError(404, 'Nie znaleziono pracownika.');
        const employee = db.prepare('SELECT id, name, role, phone FROM employees WHERE id = ?').get(employeeId);
        for (const client of clients) {
          client.write(`event: directory-updated\ndata: ${JSON.stringify({ employeeId })}\n\n`);
        }
        sendJson(response, 200, { employee });
        return;
      }

      if (url.pathname === '/api/schedules' && request.method === 'GET') {
        const fromDate = url.searchParams.get('from') || '';
        const toDate = url.searchParams.get('to') || fromDate;
        const locationId = url.searchParams.get('locationId');
        if (!validDate(fromDate) || !validDate(toDate) || toDate < fromDate) {
          throw new HttpError(400, 'Podaj prawidłowy zakres dat grafiku.');
        }
        if (locationId && !LOCATIONS.some((location) => location.id === locationId)) {
          throw new HttpError(400, 'Nieznany punkt gastronomiczny.');
        }
        const rows = db.prepare(`
          SELECT s.id, s.employee_id AS employeeId, e.name AS employeeName,
                 e.role, e.phone, s.location_id AS locationId,
                 s.work_date AS workDate, s.scheduled_start AS scheduledStart,
                 s.vehicle_id AS vehicleId, v.registration, s.assigned_by AS assignedBy,
                 s.revision, s.created_at AS createdAt, s.updated_at AS updatedAt
          FROM schedules s
          JOIN employees e ON e.id = s.employee_id
          LEFT JOIN vehicles v ON v.id = s.vehicle_id
          WHERE s.work_date >= ? AND s.work_date <= ?
            AND (? IS NULL OR s.location_id = ?)
          ORDER BY s.work_date, s.location_id, s.scheduled_start, e.role, e.name
        `).all(fromDate, toDate, locationId, locationId);
        sendJson(response, 200, rows.map((row) => ({
          ...row,
          locationName: LOCATIONS.find((location) => location.id === row.locationId).name,
        })));
        return;
      }

      if (url.pathname === '/api/schedules' && request.method === 'POST') {
        const body = await readJson(request);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw new HttpError(400, 'Grafik musi być obiektem.');
        }
        const employeeId = typeof body.employeeId === 'string' ? body.employeeId : '';
        const locationId = typeof body.locationId === 'string' ? body.locationId : '';
        const workDate = typeof body.workDate === 'string' ? body.workDate : '';
        const scheduledStart = typeof body.scheduledStart === 'string' ? body.scheduledStart : '';
        const vehicleId = typeof body.vehicleId === 'string' && body.vehicleId ? body.vehicleId : null;
        const managerName = typeof body.managerName === 'string' ? body.managerName.trim() : '';
        if (!employeeId) throw new HttpError(400, 'Wybierz pracownika.');
        if (!LOCATIONS.some((location) => location.id === locationId)) throw new HttpError(400, 'Wybierz prawidłowy punkt.');
        if (!validDate(workDate)) throw new HttpError(400, 'Wybierz prawidłową datę pracy.');
        if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(scheduledStart)) throw new HttpError(400, 'Godzina planowana musi mieć format 24-godzinny GG:MM.');
        if (!managerName || managerName.length > 120) throw new HttpError(400, 'Podaj imię i nazwisko osoby układającej grafik.');
        const employee = db.prepare('SELECT id, name, role, phone FROM employees WHERE id = ?').get(employeeId);
        if (!employee) throw new HttpError(404, 'Nie znaleziono pracownika.');
        if (vehicleId && employee.role !== 'kierowca') throw new HttpError(400, 'Samochód można przypisać tylko kierowcy.');
        if (vehicleId && !db.prepare('SELECT id FROM vehicles WHERE id = ?').get(vehicleId)) {
          throw new HttpError(400, 'Nie znaleziono samochodu.');
        }
        const existing = db.prepare(`
          SELECT id, location_id AS locationId, scheduled_start AS scheduledStart,
                 vehicle_id AS vehicleId, assigned_by AS assignedBy, revision
          FROM schedules WHERE employee_id = ? AND work_date = ?
        `).get(employeeId, workDate);
        if (existing?.locationId === locationId
            && existing.scheduledStart === scheduledStart
            && existing.vehicleId === vehicleId) {
          sendJson(response, 200, { schedule: existing, notification: null, unchanged: true });
          return;
        }
        const now = new Date().toISOString();
        const scheduleId = existing?.id || randomUUID();
        let notificationId;
        db.exec('BEGIN IMMEDIATE');
        try {
          if (vehicleId) {
            const assignedVehicle = db.prepare(`
              SELECT employee_id FROM schedules
              WHERE work_date = ? AND vehicle_id = ? AND employee_id != ?
            `).get(workDate, vehicleId, employeeId);
            if (assignedVehicle) throw new HttpError(409, 'To auto jest już przypisane innej osobie tego dnia.');
          }
          db.prepare(`
            INSERT INTO schedules
              (id, employee_id, location_id, work_date, scheduled_start, vehicle_id,
               assigned_by, revision, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(employee_id, work_date) DO UPDATE SET
              location_id = excluded.location_id,
              scheduled_start = excluded.scheduled_start,
              vehicle_id = excluded.vehicle_id,
              assigned_by = excluded.assigned_by,
              revision = schedules.revision + 1,
              updated_at = excluded.updated_at
          `).run(
            scheduleId, employeeId, locationId, workDate, scheduledStart, vehicleId,
            managerName, existing ? existing.revision + 1 : 1, now, now,
          );
          const location = LOCATIONS.find((item) => item.id === locationId);
          const subject = `${existing ? 'Aktualizacja' : 'Nowy grafik'}: ${employee.name} · ${workDate}`;
          const bodyText = [
            existing ? 'Zaktualizowano zaplanowaną zmianę.' : 'Dodano nową zmianę do grafiku.',
            `Pracownik: ${employee.name} (${employee.role})`,
            `Telefon: ${employee.phone || 'nieuzupełniony'}`,
            `Punkt: ${location.name}`,
            `Data: ${workDate}`,
            `Planowane wejście: ${scheduledStart}`,
            `Samochód: ${vehicleId ? `${vehicleId.replace('-', ' ').toUpperCase()} · ${db.prepare('SELECT registration FROM vehicles WHERE id = ?').get(vehicleId).registration}` : 'bez przypisanego auta'}`,
            `Ustawił(a): ${managerName}`,
          ].join('\n');
          notificationId = randomUUID();
          db.prepare(`
            INSERT INTO notification_outbox
              (id, schedule_id, recipient, subject, body, status, last_error, created_at)
            VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)
          `).run(
            notificationId, scheduleId, managerEmail, subject, bodyText,
            mailSender ? '' : 'SMTP nie skonfigurowany; wiadomość oczekuje w kolejce.',
            now,
          );
          db.exec('COMMIT');
        } catch (error) {
          try {
            db.exec('ROLLBACK');
          } catch {
            // The transaction may have been rolled back before the error was raised.
          }
          if (error instanceof HttpError) throw error;
          if (error.errcode === 2067) throw new HttpError(409, 'To auto jest już przypisane innej osobie tego dnia.');
          throw error;
        }

        const notification = await deliverNotification(db, mailSender, notificationId);
        const schedule = db.prepare(`
          SELECT s.id, s.employee_id AS employeeId, e.name AS employeeName,
                 e.role, e.phone, s.location_id AS locationId, s.work_date AS workDate,
                 s.scheduled_start AS scheduledStart, s.vehicle_id AS vehicleId,
                 v.registration, s.assigned_by AS assignedBy, s.revision,
                 s.created_at AS createdAt, s.updated_at AS updatedAt
          FROM schedules s
          JOIN employees e ON e.id = s.employee_id
          LEFT JOIN vehicles v ON v.id = s.vehicle_id
          WHERE s.id = ?
        `).get(scheduleId);
        for (const client of clients) {
          client.write(`event: schedule-updated\ndata: ${JSON.stringify({
            id: schedule.id,
            employeeId,
            locationId,
            workDate,
          })}\n\n`);
        }
        sendJson(response, existing ? 200 : 201, { schedule, notification });
        return;
      }

      if (url.pathname === '/api/notifications' && request.method === 'GET') {
        const rows = db.prepare(`
          SELECT id, schedule_id AS scheduleId, recipient, subject, status,
                 attempts, last_error AS lastError, created_at AS createdAt, sent_at AS sentAt
          FROM notification_outbox ORDER BY created_at DESC LIMIT 100
        `).all();
        sendJson(response, 200, rows);
        return;
      }

      const retryPath = url.pathname.match(/^\/api\/notifications\/([^/]+)\/retry$/);
      if (retryPath && request.method === 'POST') {
        if (!mailSender) throw new HttpError(503, 'SMTP nie jest skonfigurowany na serwerze.');
        const notificationId = decodeURIComponent(retryPath[1]);
        const notification = await deliverNotification(db, mailSender, notificationId);
        if (!notification) throw new HttpError(404, 'Nie znaleziono powiadomienia.');
        if (notification.status === 'failed') throw new HttpError(502, notification.lastError);
        sendJson(response, 200, { notification });
        return;
      }

      if (url.pathname === '/api/payroll-approvals' && request.method === 'GET') {
        const weekStart = url.searchParams.get('from') || '';
        if (!validWeekStart(weekStart)) throw new HttpError(400, 'Początek tygodnia musi być poniedziałkiem.');
        const weekEnd = weekEndDate(weekStart);
        const rows = db.prepare(`
          SELECT location_id, work_date, version, updated_at, payload
          FROM cards WHERE work_date >= ? AND work_date <= ?
          ORDER BY work_date, location_id
        `).all(weekStart, weekEnd);
        const latest = db.prepare(`
          SELECT id, approved_at, manager_name, source_hash, snapshot
          FROM payroll_approvals WHERE week_start = ? ORDER BY id DESC LIMIT 1
        `).get(weekStart);
        let approval = null;
        if (latest) {
          const currentHash = hashCardRecords(rows.map(parseCardRow));
          approval = {
            id: latest.id,
            weekStart,
            weekEnd,
            managerName: latest.manager_name,
            approvedAt: latest.approved_at,
            isCurrent: currentHash === latest.source_hash,
            snapshot: JSON.parse(latest.snapshot),
          };
        }
        sendJson(response, 200, { approval });
        return;
      }

      if (url.pathname === '/api/payroll-approvals' && request.method === 'POST') {
        const body = await readJsonObject(request);
        const weekStart = body.weekStart;
        const managerName = typeof body.managerName === 'string' ? body.managerName.trim() : '';
        if (!validWeekStart(weekStart)) throw new HttpError(400, 'Początek tygodnia musi być poniedziałkiem.');
        if (!managerName || managerName.length > 120) throw new HttpError(400, 'Podaj imię i nazwisko menadżera zatwierdzającego.');
        const weekEnd = weekEndDate(weekStart);
        const rows = db.prepare(`
          SELECT location_id, work_date, version, updated_at, payload
          FROM cards WHERE work_date >= ? AND work_date <= ?
          ORDER BY work_date, location_id
        `).all(weekStart, weekEnd);
        if (!rows.length) throw new HttpError(409, 'Brak kart w wybranym tygodniu.');
        const records = rows.map(parseCardRow);
        for (const record of records) {
          if (record.card.status !== 'closed') throw new HttpError(409, `Karta ${record.locationId} z ${record.workDate} nie jest zamknięta.`);
          if (record.card.workers.some((worker) => !worker.checkOut)) {
            throw new HttpError(409, `Na karcie ${record.locationId} z ${record.workDate} są pracownicy bez godziny wyjścia.`);
          }
        }
        const sources = records.map((record) => ({
          locationId: record.locationId,
          workDate: record.workDate,
          version: record.version,
          card: record.card,
        }));
        const sourceHash = createHash('sha256').update(JSON.stringify(sources)).digest('hex');
        const previous = db.prepare(`
          SELECT source_hash FROM payroll_approvals WHERE week_start = ? ORDER BY id DESC LIMIT 1
        `).get(weekStart);
        if (previous?.source_hash === sourceHash) {
          throw new HttpError(409, 'Ta wersja tygodniówki jest już zatwierdzona.');
        }
        const report = buildWeeklyReport(records.map((record) => record.card));
        const snapshot = {
          cardCount: records.length,
          employeeCount: report.length,
          totalHours: roundMoney(report.reduce((sum, worker) => sum + worker.hours, 0)),
          totalAmount: roundMoney(report.reduce((sum, worker) => sum + worker.amount, 0)),
          employees: report,
        };
        const approvedAt = new Date().toISOString();
        const inserted = db.prepare(`
          INSERT INTO payroll_approvals
            (week_start, week_end, approved_at, manager_name, source_hash, snapshot)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(weekStart, weekEnd, approvedAt, managerName, sourceHash, JSON.stringify(snapshot));
        sendJson(response, 201, {
          approval: {
            id: Number(inserted.lastInsertRowid),
            weekStart,
            weekEnd,
            managerName,
            approvedAt,
            isCurrent: true,
            snapshot,
          },
        });
        return;
      }

      if (url.pathname === '/api/payouts' && request.method === 'GET') {
        const weekStart = url.searchParams.get('from') || '';
        if (!validWeekStart(weekStart)) throw new HttpError(400, 'Początek tygodnia musi być poniedziałkiem.');
        const rows = db.prepare(`
          SELECT id, week_start, employee_key, employee_name, role, amount,
                 payment_method, paid_at, manager_name, approval_id
          FROM payouts WHERE week_start = ? ORDER BY employee_name
        `).all(weekStart);
        sendJson(response, 200, rows);
        return;
      }

      if (url.pathname === '/api/payouts' && request.method === 'POST') {
        const body = await readJsonObject(request);
        const weekStart = body.weekStart;
        const managerName = typeof body.managerName === 'string' ? body.managerName.trim() : '';
        const key = typeof body.employeeKey === 'string' ? body.employeeKey : '';
        const paymentMethod = body.paymentMethod;
        if (!validWeekStart(weekStart)) throw new HttpError(400, 'Początek tygodnia musi być poniedziałkiem.');
        if (!managerName || managerName.length > 120) throw new HttpError(400, 'Podaj imię i nazwisko menadżera realizującego wypłatę.');
        if (!key || key.length > 200) throw new HttpError(400, 'Nieprawidłowy identyfikator pracownika.');
        if (!['gotowka', 'przelew'].includes(paymentMethod)) throw new HttpError(400, 'Nieprawidłowa forma wypłaty.');

        db.exec('BEGIN IMMEDIATE');
        try {
          const weekEnd = weekEndDate(weekStart);
          const rows = db.prepare(`
            SELECT location_id, work_date, version, updated_at, payload
            FROM cards WHERE work_date >= ? AND work_date <= ?
            ORDER BY work_date, location_id
          `).all(weekStart, weekEnd);
          const records = rows.map(parseCardRow);
          const latestApproval = db.prepare(`
            SELECT id, source_hash, snapshot FROM payroll_approvals
            WHERE week_start = ? ORDER BY id DESC LIMIT 1
          `).get(weekStart);
          if (!latestApproval || latestApproval.source_hash !== hashCardRecords(records)) {
            throw new HttpError(409, 'Najpierw zatwierdź aktualną wersję tygodniówki.');
          }
          const snapshot = JSON.parse(latestApproval.snapshot);
          const employee = snapshot.employees.find((item) => employeeKey(item) === key);
          if (!employee) throw new HttpError(404, 'Pracownik nie występuje w zatwierdzonej tygodniówce.');
          const existingPayout = db.prepare(`
            SELECT id FROM payouts WHERE week_start = ? AND employee_key = ?
          `).get(weekStart, key);
          if (existingPayout) throw new HttpError(409, 'Wypłata dla tego pracownika jest już zarejestrowana.');
          const paidAt = new Date().toISOString();
          const inserted = db.prepare(`
            INSERT INTO payouts
              (week_start, employee_key, employee_name, role, amount, payment_method,
               paid_at, manager_name, approval_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            weekStart,
            key,
            employee.name,
            employee.role,
            employee.amount,
            paymentMethod,
            paidAt,
            managerName,
            latestApproval.id,
          );
          db.exec('COMMIT');
          sendJson(response, 201, {
            payout: {
              id: Number(inserted.lastInsertRowid),
              weekStart,
              employeeKey: key,
              employeeName: employee.name,
              role: employee.role,
              amount: employee.amount,
              paymentMethod,
              paidAt,
              managerName,
              approvalId: latestApproval.id,
            },
          });
          return;
        } catch (error) {
          try {
            db.exec('ROLLBACK');
          } catch {
            // The transaction may have been rolled back before the error was raised.
          }
          if (error instanceof HttpError) throw error;
          if (error.errcode === 2067) {
            throw new HttpError(409, 'Wypłata dla tego pracownika jest już zarejestrowana.');
          }
          throw error;
        }
      }

      if (request.method === 'GET' && url.pathname === '/api/events') {
        response.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        response.write('retry: 5000\n\n');
        clients.add(response);
        const heartbeat = setInterval(() => response.write(': ping\n\n'), 20_000);
        response.on('close', () => {
          clearInterval(heartbeat);
          clients.delete(response);
        });
        return;
      }

      if (request.method === 'GET' && url.pathname === '/api/cards') {
        const fromDate = url.searchParams.get('from');
        const toDate = url.searchParams.get('to');
        let rows;
        if (fromDate && toDate) {
          rows = db.prepare(`
            SELECT location_id, work_date, version, updated_at, payload
            FROM cards WHERE work_date >= ? AND work_date <= ?
            ORDER BY work_date, location_id
          `).all(fromDate, toDate);
        } else {
          rows = db.prepare(`
            SELECT location_id, work_date, version, updated_at, payload
            FROM cards ORDER BY work_date DESC, location_id
          `).all();
        }
        sendJson(response, 200, rows.map(parseCardRow));
        return;
      }

      const cardPath = url.pathname.match(/^\/api\/cards\/([^/]+)\/(\d{4}-\d{2}-\d{2})$/);
      if (cardPath && request.method === 'GET') {
        const locationId = decodeURIComponent(cardPath[1]);
        const workDate = cardPath[2];
        const row = db.prepare(`
          SELECT location_id, work_date, version, updated_at, payload
          FROM cards WHERE location_id = ? AND work_date = ?
        `).get(locationId, workDate);
        if (!row) {
          sendJson(response, 404, { error: 'Nie znaleziono Karty Dnia.' });
          return;
        }
        sendJson(response, 200, parseCardRow(row));
        return;
      }

      if (cardPath && request.method === 'PUT') {
        const locationId = decodeURIComponent(cardPath[1]);
        const workDate = cardPath[2];
        const body = await readJsonObject(request);
        if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 0) {
          throw new HttpError(400, 'Brak prawidłowej wersji bazowej karty.');
        }
        const validationError = validateCard(body.card, locationId, workDate);
        if (validationError) throw new HttpError(400, validationError);

        db.exec('BEGIN IMMEDIATE');
        try {
          const current = db.prepare(`
            SELECT version FROM cards WHERE location_id = ? AND work_date = ?
          `).get(locationId, workDate);
          const currentVersion = current?.version ?? 0;
          if (currentVersion !== body.expectedVersion) {
            db.exec('ROLLBACK');
            const latest = db.prepare(`
              SELECT location_id, work_date, version, updated_at, payload
              FROM cards WHERE location_id = ? AND work_date = ?
            `).get(locationId, workDate);
            sendJson(response, 409, {
              error: 'Karta została zmieniona na innym urządzeniu. Wymagana jest ręczna weryfikacja.',
              current: latest ? parseCardRow(latest) : null,
            });
            return;
          }

          const version = currentVersion + 1;
          const updatedAt = new Date().toISOString();
          const payload = JSON.stringify(body.card);
          db.prepare(`
            INSERT INTO cards (location_id, work_date, version, updated_at, payload)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(location_id, work_date) DO UPDATE SET
              version = excluded.version,
              updated_at = excluded.updated_at,
              payload = excluded.payload
          `).run(locationId, workDate, version, updatedAt, payload);
          db.prepare(`
            INSERT INTO card_events (location_id, work_date, version, occurred_at, payload)
            VALUES (?, ?, ?, ?, ?)
          `).run(locationId, workDate, version, updatedAt, payload);
          db.exec('COMMIT');

          const result = {
            id: `${locationId}:${workDate}`,
            locationId,
            workDate,
            version,
            updatedAt,
            card: body.card,
          };
          for (const client of clients) {
            client.write(`event: card-updated\ndata: ${JSON.stringify({
              id: result.id,
              locationId,
              workDate,
              version,
              updatedAt,
            })}\n\n`);
          }
          sendJson(response, 200, result);
          return;
        } catch (error) {
          try {
            db.exec('ROLLBACK');
          } catch {
            // The transaction may already have been rolled back for a conflict.
          }
          throw error;
        }
      }

      if (url.pathname.startsWith('/api/')) throw new HttpError(404, 'Nieznany endpoint API.');
      if (request.method !== 'GET' && request.method !== 'HEAD') throw new HttpError(405, 'Metoda niedozwolona.');
      if (request.method === 'HEAD') {
        const pathname = new URL(request.url, 'http://localhost').pathname;
        const filePath = resolve(publicDir, pathname === '/' ? 'index.html' : pathname.slice(1));
        if (!filePath.startsWith(`${publicDir}${sep}`) || !existsSync(filePath)) {
          throw new HttpError(404, 'Nie znaleziono pliku.');
        }
        response.writeHead(200, {
          'Content-Type': MIME_TYPES.get(extname(filePath)) ?? 'application/octet-stream',
          'Cache-Control': 'no-cache',
          'X-Content-Type-Options': 'nosniff',
        });
        response.end();
        return;
      }
      serveStatic(request, response, publicDir);
    } catch (error) {
      if (response.headersSent) {
        response.destroy(error);
        return;
      }
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error(error);
      sendJson(response, status, { error: status === 500 ? 'Wystąpił błąd serwera.' : error.message });
    }
  };
  const server = tlsKeyFile
    ? createHttpsServer({ key: readFileSync(tlsKeyFile), cert: readFileSync(tlsCertFile) }, handler)
    : createHttpServer(handler);

  server.on('close', () => db.close());
  return server;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath && pathToFileURL(invokedPath).href === import.meta.url) {
  const server = createAppServer();
  const port = Number(process.env.PORT || 4173);
  const host = process.env.HOST || '0.0.0.0';
  const scheme = process.env.TLS_KEY_FILE ? 'https' : 'http';
  server.listen(port, host, () => {
    console.log(`Vulpine Pizza działa na ${scheme}://${host}:${port}`);
    console.log(`Baza danych: ${process.env.VULPINE_DB_PATH || resolve(ROOT, 'data', 'vulpine.sqlite')}`);
    if (!process.env.TLS_KEY_FILE) console.warn('Brak TLS — udostępniaj wyłącznie w zaufanej sieci lokalnej.');
    console.warn('Prototyp nie ma logowania — nie wystawiaj go do publicznego internetu.');
  });
}

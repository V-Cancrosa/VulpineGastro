// Wspólny, asynchroniczny interfejs bazy dla serwera Node (node:sqlite) i Cloudflare D1.
// all/get/run przyjmują SQL i parametry; batch wykonuje listę zapytań atomowo.

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS vehicles (
    id TEXT PRIMARY KEY,
    registration TEXT NOT NULL UNIQUE,
    fuel TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS employees (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK (role IN ('kucharz', 'pomoc', 'kierowca')),
    phone TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS cards (
    location_id TEXT NOT NULL,
    work_date TEXT NOT NULL,
    version INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (location_id, work_date)
  )`,
  `CREATE TABLE IF NOT EXISTS card_events (
    id INTEGER PRIMARY KEY,
    location_id TEXT NOT NULL,
    work_date TEXT NOT NULL,
    version INTEGER NOT NULL,
    occurred_at TEXT NOT NULL,
    payload TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS payroll_approvals (
    id INTEGER PRIMARY KEY,
    week_start TEXT NOT NULL,
    week_end TEXT NOT NULL,
    approved_at TEXT NOT NULL,
    manager_name TEXT NOT NULL,
    source_hash TEXT NOT NULL,
    snapshot TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS payroll_approvals_week ON payroll_approvals (week_start, id)`,
  `CREATE TABLE IF NOT EXISTS schedules (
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
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS schedules_vehicle_day_unique
    ON schedules (vehicle_id, work_date) WHERE vehicle_id IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS notification_outbox (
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
  )`,
  `CREATE TABLE IF NOT EXISTS payouts (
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
  )`,
  // Konta aplikacji. Kolumna email przechowuje login (adres e-mail albo np. „piatkowo”).
  `CREATE TABLE IF NOT EXISTS users (
    email TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK (role IN ('punkt', 'menadzer', 'szef', 'serwis')),
    location_id TEXT,
    label TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    created_by TEXT NOT NULL,
    password_hash TEXT NOT NULL DEFAULT '',
    must_change INTEGER NOT NULL DEFAULT 0,
    failed_logins INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    login TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS sessions_login ON sessions (login)`,
];

export function isUniqueViolation(error) {
  return /UNIQUE constraint failed/i.test(String(error?.message ?? error))
    || error?.errcode === 2067;
}

// node:sqlite (DatabaseSync) — zapytania synchroniczne opakowane w obietnice.
export function nodeSqliteAdapter(database) {
  const run = (sql, params) => {
    const result = database.prepare(sql).run(...params);
    return { changes: Number(result.changes), lastRowId: Number(result.lastInsertRowid) };
  };
  return {
    kind: 'node',
    async all(sql, ...params) { return database.prepare(sql).all(...params); },
    async get(sql, ...params) { return database.prepare(sql).get(...params) ?? null; },
    async run(sql, ...params) { return run(sql, params); },
    async batch(statements) {
      database.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map(([sql, params = []]) => run(sql, params));
        database.exec('COMMIT');
        return results;
      } catch (error) {
        try { database.exec('ROLLBACK'); } catch { /* transakcja mogła już zostać wycofana */ }
        throw error;
      }
    },
    async exec(sql) { database.exec(sql); },
    close() { database.close(); },
  };
}

// Cloudflare D1 — batch jest atomowy (jedna transakcja).
export function d1Adapter(d1) {
  const toRun = (result) => ({ changes: Number(result.meta?.changes ?? 0), lastRowId: Number(result.meta?.last_row_id ?? 0) });
  return {
    kind: 'd1',
    async all(sql, ...params) { return (await d1.prepare(sql).bind(...params).all()).results; },
    async get(sql, ...params) { return (await d1.prepare(sql).bind(...params).first()) ?? null; },
    async run(sql, ...params) { return toRun(await d1.prepare(sql).bind(...params).run()); },
    async batch(statements) {
      const results = await d1.batch(statements.map(([sql, params = []]) => d1.prepare(sql).bind(...params)));
      return results.map(toRun);
    },
    async exec(sql) { await d1.prepare(sql).run(); },
  };
}

export async function ensureSchema(db) {
  if (db.kind === 'node') {
    await db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    for (const statement of SCHEMA) await db.exec(statement);
    const columns = await db.all('PRAGMA table_info(employees)');
    if (!columns.some((column) => column.name === 'phone')) {
      await db.exec("ALTER TABLE employees ADD COLUMN phone TEXT NOT NULL DEFAULT ''");
    }
    return;
  }
  await db.batch(SCHEMA.map((sql) => [sql]));
}

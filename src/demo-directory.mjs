import { randomInt, randomUUID } from 'node:crypto';

const GIVEN_NAMES = [
  'Aleksander', 'Alicja', 'Antoni', 'Barbara', 'Bartosz', 'Dawid', 'Ewa',
  'Filip', 'Hanna', 'Iga', 'Jakub', 'Julia', 'Kacper', 'Karolina', 'Krzysztof',
  'Lena', 'Maja', 'Marek', 'Natalia', 'Oskar', 'Piotr', 'Robert', 'Szymon',
  'Tomasz', 'Wiktoria', 'Zofia',
];

const SURNAMES = [
  'Adamski', 'Baran', 'Czarnecki', 'Dabrowski', 'Gorski', 'Jankowski',
  'Kaminski', 'Kaczmarek', 'Kowalczyk', 'Krawczyk', 'Lewandowski', 'Mazur',
  'Nowak', 'Pawlak', 'Piotrowski', 'Sikora', 'Wojcik', 'Zielinski',
];

const PLATE_ALPHABET = 'ABCDEFGHJKLMNPRSTUVWXYZ0123456789';

function randomItem(items) {
  return items[randomInt(items.length)];
}

function randomPlate(existing) {
  let registration;
  do {
    let suffix = '';
    for (let index = 0; index < 6; index += 1) suffix += randomItem(PLATE_ALPHABET);
    registration = `DEMO-${suffix}`;
  } while (existing.has(registration));
  existing.add(registration);
  return registration;
}

export function createDemoDirectory() {
  const registrations = new Set();
  const vehicles = Array.from({ length: 8 }, (_, index) => ({
    id: `auto-${index + 1}`,
    registration: randomPlate(registrations),
    fuel: 'LPG',
  }));
  const roles = [
    'kucharz', 'kucharz',
    'pomoc', 'pomoc',
    ...Array(10).fill('kierowca'),
  ];
  const names = new Set();
  const employees = roles.map((role, index) => {
    let name;
    do {
      name = `${randomItem(GIVEN_NAMES)} ${randomItem(SURNAMES)}`;
    } while (names.has(name));
    names.add(name);
    return {
      id: randomUUID(),
      name,
      role,
      phone: '',
    };
  });
  return { vehicles, employees };
}

export function seedDemoDirectory(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS vehicles (
      id TEXT PRIMARY KEY,
      registration TEXT NOT NULL UNIQUE,
      fuel TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS employees (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL CHECK (role IN ('kucharz', 'pomoc', 'kierowca')),
      phone TEXT NOT NULL DEFAULT ''
    );
  `);
  const employeeColumns = db.prepare('PRAGMA table_info(employees)').all();
  if (!employeeColumns.some((column) => column.name === 'phone')) {
    db.exec("ALTER TABLE employees ADD COLUMN phone TEXT NOT NULL DEFAULT ''");
  }

  const generated = createDemoDirectory();
  const vehicleCount = db.prepare('SELECT COUNT(*) AS count FROM vehicles').get().count;
  if (vehicleCount === 0) {
    const insertVehicle = db.prepare('INSERT INTO vehicles (id, registration, fuel) VALUES (?, ?, ?)');
    for (const vehicle of generated.vehicles) {
      insertVehicle.run(vehicle.id, vehicle.registration, vehicle.fuel);
    }
  }

  const employeeCount = db.prepare('SELECT COUNT(*) AS count FROM employees').get().count;
  if (employeeCount === 0) {
    const insertEmployee = db.prepare('INSERT INTO employees (id, name, role, phone) VALUES (?, ?, ?, ?)');
    for (const employee of generated.employees) {
      insertEmployee.run(employee.id, employee.name, employee.role, employee.phone);
    }
  }
}

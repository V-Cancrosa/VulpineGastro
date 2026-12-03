// Losowanie przez Web Crypto — działa w Node i w Cloudflare Workers.
function randomInt(max) {
  const values = new Uint32Array(1);
  crypto.getRandomValues(values);
  return values[0] % max;
}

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
      id: crypto.randomUUID(),
      name,
      role,
      phone: '',
    };
  });
  return { vehicles, employees };
}

// Wypełnia pusty katalog przykładowymi danymi (tylko gdy tabele są puste).
export async function seedDemoDirectory(db) {
  const generated = createDemoDirectory();
  const statements = [];
  const vehicleCount = (await db.get('SELECT COUNT(*) AS count FROM vehicles')).count;
  if (Number(vehicleCount) === 0) {
    for (const vehicle of generated.vehicles) {
      statements.push(['INSERT OR IGNORE INTO vehicles (id, registration, fuel) VALUES (?, ?, ?)',
        [vehicle.id, vehicle.registration, vehicle.fuel]]);
    }
  }
  const employeeCount = (await db.get('SELECT COUNT(*) AS count FROM employees')).count;
  if (Number(employeeCount) === 0) {
    for (const employee of generated.employees) {
      statements.push(['INSERT OR IGNORE INTO employees (id, name, role, phone) VALUES (?, ?, ?, ?)',
        [employee.id, employee.name, employee.role, employee.phone]]);
    }
  }
  if (statements.length) await db.batch(statements);
}

// Model sekcji Karty Dnia odwzorowanych z arkusza „Lista Dnia” (ser, ciasto, kasetka,
// bilans kierowców, przebiegi, lista zamówień). Moduł jest czysty (bez DOM), więc
// korzysta z niego zarówno przeglądarka, jak i serwer oraz testy.

// Dostawcy list zamówień. Kurczaki zamawiane są telefonicznie bez stałej listy.
export const ORDER_VENDORS = ['Makro', 'Gastromax', 'Ali-Baba', 'Opakowania'];

// Dni składania zamówień: poniedziałek (1) i piątek (5).
export const ORDER_WEEKDAYS = [1, 5];

// Katalog na podstawie zakładki „Makro 02-12-2026” (Piątkowo). Stan MAX można później
// ustawiać osobno dla punktu.
export const ORDER_CATALOG = [
  { id: "makro-koszulki-na-dokumenty-200sztuk", vendor: "Makro", category: "Artykuły biurowe", name: "Koszulki na dokumenty| 200sztuk", max: 1 },
  { id: "makro-markery-12-sztuk", vendor: "Makro", category: "Artykuły biurowe", name: "Markery| 12 sztuk", max: 1 },
  { id: "makro-papier-do-kasy-10sztuk", vendor: "Makro", category: "Artykuły biurowe", name: "Papier do kasy| 10sztuk", max: 2 },
  { id: "makro-papier-do-terminali-10sztuk", vendor: "Makro", category: "Artykuły biurowe", name: "Papier do terminali| 10sztuk", max: 2 },
  { id: "makro-papier-do-systemu-10sztuk", vendor: "Makro", category: "Artykuły biurowe", name: "Papier do systemu| 10sztuk", max: 2 },
  { id: "makro-dlugopis-20sztuk", vendor: "Makro", category: "Artykuły biurowe", name: "Długopis| 20sztuk", max: 1 },
  { id: "makro-zszywki-24-6-1000sztuk", vendor: "Makro", category: "Artykuły biurowe", name: "Zszywki 24/6 | 1000sztuk", max: 1 },
  { id: "makro-worki-na-smieci-240l-10sztuk", vendor: "Makro", category: "Artukuły jednorazowe", name: "Worki na śmieci 240L| 10sztuk", max: 1 },
  { id: "makro-koperty-na-wyplaty", vendor: "Makro", category: "Artukuły jednorazowe", name: "Koperty na wypłaty", max: 1 },
  { id: "makro-folia-aluminiowa-1sztuka", vendor: "Makro", category: "Artukuły jednorazowe", name: "Folia aluminiowa| 1sztuka", max: 1 },
  { id: "makro-nuggetsy", vendor: "Makro", category: "Artykuły mrożone", name: "Nuggetsy", max: 4 },
  { id: "makro-stripsy", vendor: "Makro", category: "Artykuły mrożone", name: "Stripsy", max: 4 },
  { id: "makro-brokuly-2-25kg", vendor: "Makro", category: "Artykuły mrożone", name: "Brokuły| 2,25kg", max: 1 },
  { id: "makro-frytki-stekowe-2-5kg", vendor: "Makro", category: "Artykuły mrożone", name: "Frytki stekowe| 2,5kg", max: 4 },
  { id: "makro-frytki-z-batatow-2-5kg", vendor: "Makro", category: "Artykuły mrożone", name: "Frytki z batatów| 2,5kg", max: 1 },
  { id: "makro-kuleczki-ziemniaczane-2-5kg", vendor: "Makro", category: "Artykuły mrożone", name: "Kuleczki ziemniaczane| 2,5kg", max: 1 },
  { id: "makro-papryka-slodka-2-5kg", vendor: "Makro", category: "Artykuły mrożone", name: "Papryka słodka| 2,5kg", max: 3 },
  { id: "makro-talarki-ziemniaczane-2-5kg", vendor: "Makro", category: "Artykuły mrożone", name: "Talarki ziemniaczane| 2,5kg", max: 1 },
  { id: "makro-kebab-drobiowy-2-5kg", vendor: "Makro", category: "Artykuły mrożone", name: "Kebab drobiowy| 2,5kg", max: 5 },
  { id: "makro-miotla-z-trzonkiem", vendor: "Makro", category: "Artykuły przemysłowe", name: "Miotła z trzonkiem", max: 1 },
  { id: "makro-mop-sznurkowy-3-sztuki", vendor: "Makro", category: "Artykuły przemysłowe", name: "Mop sznurkowy| 3 sztuki", max: 2 },
  { id: "makro-recznik-papierowy", vendor: "Makro", category: "Artykuły przemysłowe", name: "Ręcznik Papierowy", max: 3 },
  { id: "makro-zmiotka-z-szufelka-1-sztuk", vendor: "Makro", category: "Artykuły przemysłowe", name: "Zmiotka z szufelką| 1 sztuk", max: 1 },
  { id: "makro-plyn-do-chlodnic-5l", vendor: "Makro", category: "Artykuły przemysłowe", name: "Płyn do chłodnic| 5L", max: 1 },
  { id: "makro-plyn-do-spryskiwaczy-5l", vendor: "Makro", category: "Artykuły przemysłowe", name: "Plyn do spryskiwaczy| 5L", max: 4 },
  { id: "makro-maka-pszenna-typ-450-10x1kg", vendor: "Makro", category: "Artykuły sypkie", name: "Mąka pszenna typ 450| 10x1kg", max: 20 },
  { id: "makro-semola-5kg", vendor: "Makro", category: "Artykuły sypkie", name: "Semola| 5kg", max: 1 },
  { id: "makro-cukier-10x1kg", vendor: "Makro", category: "Cukier i słodziki", name: "Cukier| 10x1kg", max: 1 },
  { id: "makro-scierka-kuchenna-30-sztuk", vendor: "Makro", category: "Detergenty", name: "Ścierka kuchenna| 30 sztuk", max: 1 },
  { id: "makro-dix-odtluszczacz-uniwersalny-1sztuka", vendor: "Makro", category: "Detergenty", name: "DIX Odtłuszczacz uniwersalny|1sztuka", max: 4 },
  { id: "makro-zmywak-kuchenny-5-sztuk", vendor: "Makro", category: "Detergenty", name: "Zmywak kuchenny| 5 sztuk", max: 1 },
  { id: "makro-plyn-do-mycia-naczyn-fairy", vendor: "Makro", category: "Detergenty", name: "Płyn do mycia naczyń FAIRY", max: 1 },
  { id: "makro-plyn-do-mycia-szyb-600ml", vendor: "Makro", category: "Detergenty", name: "Płyn do mycia szyb| 600ml", max: 2 },
  { id: "makro-druciaki-stalowe-6-sztuk", vendor: "Makro", category: "Detergenty", name: "Druciaki stalowe| 6 sztuk", max: 1 },
  { id: "makro-plyn-do-podlog-5l", vendor: "Makro", category: "Detergenty", name: "Płyn do podłóg| 5L", max: 1 },
  { id: "makro-zel-do-wc-1-sztuka", vendor: "Makro", category: "Detergenty", name: "Żel do WC| 1 sztuka", max: 1 },
  { id: "makro-papier-toaletowy-8sztuk", vendor: "Makro", category: "Detergenty", name: "Papier toaletowy| 8sztuk", max: 1 },
  { id: "makro-ketchup-1kg", vendor: "Makro", category: "Konserwy i przetwory", name: "Ketchup| 1kg", max: 4 },
  { id: "makro-kukurydza", vendor: "Makro", category: "Konserwy i przetwory", name: "Kukurydza", max: 3 },
  { id: "makro-arabski-800g", vendor: "Makro", category: "Konserwy i przetwory", name: "Arabski| 800g", max: 8 },
  { id: "makro-bbq-800g", vendor: "Makro", category: "Konserwy i przetwory", name: "BBQ| 800g", max: 8 },
  { id: "makro-bazyliowy-800g", vendor: "Makro", category: "Konserwy i przetwory", name: "Bazyliowy| 800g", max: 8 },
  { id: "makro-teriyaki", vendor: "Makro", category: "Konserwy i przetwory", name: "Teriyaki", max: 4 },
  { id: "makro-meksykanski-800g", vendor: "Makro", category: "Konserwy i przetwory", name: "Meksykański| 800g", max: 8 },
  { id: "makro-serowy-800g", vendor: "Makro", category: "Konserwy i przetwory", name: "Serowy| 800g", max: 8 },
  { id: "makro-zurawina-1kg", vendor: "Makro", category: "Konserwy i przetwory", name: "Żurawina| 1kg", max: 3 },
  { id: "makro-dunski-800g", vendor: "Makro", category: "Konserwy i przetwory", name: "Duński| 800g", max: 4 },
  { id: "makro-gruszka", vendor: "Makro", category: "Konserwy i przetwory", name: "Gruszka", max: 3 },
  { id: "makro-1000-wysp-800g", vendor: "Makro", category: "Konserwy i przetwory", name: "1000 wysp| 800g", max: 4 },
  { id: "makro-ogorki-2-5kg", vendor: "Makro", category: "Konserwy i przetwory", name: "Ogórki| 2,5kg", max: 2 },
  { id: "makro-ananas-3-1kg", vendor: "Makro", category: "Konserwy i przetwory", name: "Ananas| 3,1kg", max: 4 },
  { id: "makro-miod", vendor: "Makro", category: "Konserwy i przetwory", name: "Miód", max: 1 },
  { id: "makro-dressing-vinaigrette-6x-350ml", vendor: "Makro", category: "Konserwy i przetwory", name: "Dressing vinaigrette| 6x 350ml", max: 1 },
  { id: "gastromax-oliwki", vendor: "Gastromax", category: "Gastromax", name: "Oliwki", max: 3 },
  { id: "gastromax-przyprawa-do-pizzy", vendor: "Gastromax", category: "Gastromax", name: "Przyprawa do pizzy", max: 2 },
  { id: "gastromax-podklady-aluminiowe", vendor: "Gastromax", category: "Gastromax", name: "Podkłady aluminiowe", max: 4 },
  { id: "gastromax-mercedesy", vendor: "Gastromax", category: "Gastromax", name: "Mercedesy", max: 2 },
  { id: "gastromax-ananas", vendor: "Gastromax", category: "Gastromax", name: "Ananas", max: 6 },
  { id: "gastromax-jalapeno", vendor: "Gastromax", category: "Gastromax", name: "Jalapeno", max: 6 },
  { id: "gastromax-pepsi-0-5l-15x-500ml", vendor: "Gastromax", category: "Napoje", name: "Pepsi 0,5L 15x 500ml", max: 4 },
  { id: "gastromax-pepsi-max-0-5l-15x-500ml", vendor: "Gastromax", category: "Napoje", name: "Pepsi MAX 0,5L 15x 500ml", max: 3 },
  { id: "gastromax-mirinda-0-5l-15x-500ml", vendor: "Gastromax", category: "Napoje", name: "Mirinda 0,5L 15x 500ml", max: 2 },
  { id: "gastromax-7up-0-5l-15x-500ml", vendor: "Gastromax", category: "Napoje", name: "7up 0,5L 15x 500ml", max: 2 },
  { id: "gastromax-lipton-0-5l-12x-500ml", vendor: "Gastromax", category: "Napoje", name: "Lipton 0,5L 12x 500ml", max: 2 },
  { id: "ali-baba-kebab-wolowy-1kg", vendor: "Ali-Baba", category: "Alibaba", name: "Kebab wołowy 1kg", max: 10 },
  { id: "ali-baba-majonez", vendor: "Ali-Baba", category: "Alibaba", name: "Majonez", max: 2 },
  { id: "ali-baba-sos-meksykanski", vendor: "Ali-Baba", category: "Alibaba", name: "Sos meksykański", max: 2 },
  { id: "ali-baba-sos-serowy", vendor: "Ali-Baba", category: "Alibaba", name: "Sos serowy", max: 2 },
  { id: "ali-baba-sos-bbq", vendor: "Ali-Baba", category: "Alibaba", name: "Sos BBQ", max: 2 },
  { id: "opakowania-menubox-trojdzielny-50szt", vendor: "Opakowania", category: "Opakowania", name: "Menubox trójdzielny| 50szt", max: 1 },
  { id: "opakowania-hamburger-duzy-75-szt", vendor: "Opakowania", category: "Opakowania", name: "Hamburger duży| 75 szt", max: 2 },
  { id: "opakowania-polobiad-200szt", vendor: "Opakowania", category: "Opakowania", name: "Półobiad| 200szt", max: 1 },
  { id: "opakowania-pucharek-salatkowy-750ml-100szt", vendor: "Opakowania", category: "Opakowania", name: "Pucharek sałatkowy 750ml| 100szt", max: 1 },
  { id: "opakowania-kubeczek-na-sos-80ml-80szt", vendor: "Opakowania", category: "Opakowania", name: "Kubeczek na sos 80ml| 80szt", max: 10 },
  { id: "opakowania-torby-papierowe-320-220-250-250szt", vendor: "Opakowania", category: "Opakowania", name: "Torby papierowe 320/220/250| 250szt.", max: 1 },
  { id: "opakowania-woreczki-do-ciasta-26x35", vendor: "Opakowania", category: "Opakowania", name: "Woreczki do ciasta (26x35)", max: 3 },
  { id: "opakowania-folia-do-kurczakow-1000-szt", vendor: "Opakowania", category: "Opakowania", name: "Folia do kurczaków| 1000 szt", max: 1 },
  { id: "opakowania-rekawiczki-nitrylowe-s-m-l", vendor: "Opakowania", category: "Opakowania", name: "Rekawiczki nitrylowe - S/M/L", max: 2 },
  { id: "opakowania-sztucce-250szt", vendor: "Opakowania", category: "Opakowania", name: "Sztućce - 250szt", max: 1 },
  { id: "makro-ser-2kg", vendor: "Makro", category: "Nabiał", name: "Ser| 2kg", max: 40 },
  { id: "makro-camembert-4x105g", vendor: "Makro", category: "Nabiał", name: "Camembert| 4x105g", max: 3 },
  { id: "makro-smietana-30-1l", vendor: "Makro", category: "Nabiał", name: "Śmietana 30%| 1L", max: 10 },
  { id: "makro-rokpol-2-6kg", vendor: "Makro", category: "Nabiał", name: "Rokpol| 2,6kg", max: 1 },
  { id: "makro-feta-6x-270g", vendor: "Makro", category: "Nabiał", name: "Feta| 6x 270g", max: 1 },
  { id: "makro-oscypek-750g", vendor: "Makro", category: "Nabiał", name: "Oscypek| 750g", max: 5 },
  { id: "makro-olej-rzepakowy-5l", vendor: "Makro", category: "Oleje, oliwy i ocet", name: "Olej rzepakowy| 5L", max: 3 },
  { id: "makro-cebula-5kg", vendor: "Makro", category: "Owoce i warzywa", name: "Cebula| 5kg", max: 1 },
  { id: "makro-kapusta-pekinska-1szt", vendor: "Makro", category: "Owoce i warzywa", name: "Kapusta pekińska| 1szt", max: 4 },
  { id: "makro-kapusta-pekinska-5kg", vendor: "Makro", category: "Owoce i warzywa", name: "Kapusta pekińska| 5kg", max: 1 },
  { id: "makro-czosnek-obrany-500g", vendor: "Makro", category: "Owoce i warzywa", name: "Czosnek obrany| 500g", max: 2 },
  { id: "makro-orzechy", vendor: "Makro", category: "Owoce i warzywa", name: "Orzechy", max: 1 },
  { id: "makro-pieczarki-3kg", vendor: "Makro", category: "Owoce i warzywa", name: "Pieczarki| 3kg", max: 6 },
  { id: "makro-pomidor-6kg", vendor: "Makro", category: "Owoce i warzywa", name: "Pomidor| 6kg", max: 1 },
  { id: "makro-sol-12x-1kg", vendor: "Makro", category: "Przyprawy", name: "Sól | 12x 1kg", max: 1 },
  { id: "makro-papryka-slodka-500g", vendor: "Makro", category: "Przyprawy", name: "Papryka słodka| 500g", max: 1 },
  { id: "makro-cebula-prazona-2kg", vendor: "Makro", category: "Przyprawy", name: "Cebula prażona| 2kg", max: 2 },
  { id: "makro-papryka-lagodna-500g", vendor: "Makro", category: "Przyprawy", name: "Papryka łagodna| 500g", max: 1 },
  { id: "makro-pieprz-czarny-500g", vendor: "Makro", category: "Przyprawy", name: "Pieprz czarny| 500g", max: 1 },
  { id: "makro-curry-900g", vendor: "Makro", category: "Przyprawy", name: "Curry| 900g", max: 1 },
  { id: "makro-sol-saszetki-300x-1g", vendor: "Makro", category: "Przyprawy", name: "Sól saszetki| 300x 1g", max: 1 },
  { id: "makro-przyprawa-do-frytek-1kg", vendor: "Makro", category: "Przyprawy", name: "Przyprawa do frytek| 1kg", max: 1 },
  { id: "makro-sezam", vendor: "Makro", category: "Przekąski", name: "Sezam", max: 3 },
  { id: "makro-platki-chilli", vendor: "Makro", category: "Przekąski", name: "Płatki chilli", max: 1 },
  { id: "makro-nachos-serowe-750g", vendor: "Makro", category: "Przekąski", name: "Nachos serowe| 750g", max: 3 },
  { id: "makro-boczek-2kg", vendor: "Makro", category: "Wędliny", name: "Boczek| 2kg", max: 6 },
  { id: "makro-szynka-2kg", vendor: "Makro", category: "Wędliny", name: "Szynka| 2kg", max: 6 },
  { id: "makro-salami-1kg", vendor: "Makro", category: "Wędliny", name: "Salami| 1kg", max: 15 },
  { id: "makro-peperoni-2kg", vendor: "Makro", category: "Wędliny", name: "Peperoni| 2kg", max: 15 },
  { id: "makro-kabanosy-300g", vendor: "Makro", category: "Wędliny", name: "Kabanosy| 300g", max: 2 },
];

export const DRIVER_LEDGER_PLUS = [
  { key: 'float', label: 'Wydawka' },
  { key: 'cash', label: 'Gotówka' },
  { key: 'staffFood', label: 'Jedzenie pr.' },
];
export const DRIVER_LEDGER_MINUS = [
  { key: 'groceries', label: 'Biedronka' },
  { key: 'carService', label: 'Serwis auta' },
  { key: 'parking', label: 'Parking' },
];

const DOUGH_SIZES = ['small', 'medium', 'large'];

function num(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function isBlank(value) {
  return value === null || value === undefined || value === '';
}

export function isOrderDay(workDate) {
  const date = new Date(`${workDate}T12:00:00Z`);
  return ORDER_WEEKDAYS.includes(date.getUTCDay());
}

// Tankowanie kierowcy z wpisów tankowania tej karty.
export function driverFuelTotal(card, workerId) {
  return round2((card.fuel ?? [])
    .filter((item) => item.workerId === workerId)
    .reduce((sum, item) => sum + num(item.amount), 0));
}

// Bilans kierowcy wg arkusza: „Do oddania” = (Wydawka + Gotówka + Jedzenie pr.)
// − (Biedronka + Serwis auta + Tankowanie + Parking + Zaliczka).
export function driverBalance(worker, card) {
  const ledger = worker.ledger ?? {};
  const plus = DRIVER_LEDGER_PLUS.reduce((sum, { key }) => sum + num(ledger[key]), 0);
  const fuel = driverFuelTotal(card, worker.id);
  const advance = num(worker.advance);
  const minus = DRIVER_LEDGER_MINUS.reduce((sum, { key }) => sum + num(ledger[key]), 0) + fuel + advance;
  return { plus: round2(plus), fuel, advance: round2(advance), minus: round2(minus), handOver: round2(plus - minus) };
}

export function mileage(worker) {
  if (isBlank(worker.odometerStart) || isBlank(worker.odometerEnd)) return null;
  const distance = num(worker.odometerEnd) - num(worker.odometerStart);
  return distance >= 0 ? distance : null;
}

// Ciasto wg arkusza: Razem = suma wsadów; Zeszło = Stan start + Razem − Stan koniec.
export function doughSummary(card) {
  const made = Object.fromEntries(DOUGH_SIZES.map((size) => [size,
    (card.doughBatches ?? []).reduce((sum, batch) => sum + num(batch[size]), 0)]));
  const stock = card.doughStock ?? {};
  const used = Object.fromEntries(DOUGH_SIZES.map((size) => {
    if (isBlank(stock.start?.[size]) || isBlank(stock.end?.[size])) return [size, null];
    return [size, num(stock.start[size]) + made[size] - num(stock.end[size])];
  }));
  return { made, used, staff: stock.staff ?? {} };
}

// Sprzedaż w układzie arkusza: kanał × (Gotówka, Karta, Zapłacone), kwota i liczba zamówień.
export function salesTable(card) {
  const table = new Map();
  for (const sale of card.sales ?? []) {
    const row = table.get(sale.channel) ?? { channel: sale.channel, amount: {}, count: {}, total: 0, orders: 0 };
    row.amount[sale.payment] = round2(num(row.amount[sale.payment]) + num(sale.amount));
    row.count[sale.payment] = num(row.count[sale.payment]) + num(sale.count);
    row.total = round2(row.total + num(sale.amount));
    row.orders += num(sale.count);
    table.set(sale.channel, row);
  }
  return [...table.values()];
}

export function cashSalesTotal(card) {
  return round2((card.sales ?? []).filter((sale) => sale.payment === 'Gotówka')
    .reduce((sum, sale) => sum + num(sale.amount), 0));
}

// Stan wirtualny kasetki (przybliżenie formuły M53 z arkusza – do potwierdzenia):
// stan start + sprzedaż gotówkowa + gotówka od szefów
// − zaliczki − tankowania − wypłaty z kasetki − kwota zabrana − zakupy z kasy punktu / gotówki od klientów.
export function virtualCash(card) {
  // Start dnia = kasetka przeliczona przez kucharza na otwarcie, a gdy jej nie ma — stan z wczoraj.
  const start = isBlank(card.openingCash) ? card.previousCash : card.openingCash;
  if (isBlank(start)) return null;
  const owner = (card.ownerCash ?? []).reduce((sum, item) => sum + num(item.amount), 0);
  const advances = (card.workers ?? []).reduce((sum, worker) => sum + num(worker.advance), 0);
  const fuel = (card.fuel ?? []).reduce((sum, item) => sum + num(item.amount), 0);
  const purchases = (card.purchases ?? [])
    .filter((item) => item.paidFrom === 'point_cash' || item.paidFrom === 'customer_cash')
    .reduce((sum, item) => sum + num(item.amount), 0);
  return round2(num(start) + cashSalesTotal(card) + owner
    - advances - fuel - num(card.cashPayouts) - num(card.cashTaken) - purchases);
}

export function catalogMax(item, locationId, overrides = {}) {
  const value = overrides?.[locationId]?.[item.id];
  return isBlank(value) ? item.max : num(value);
}

// Lista zamówień: Zamówić = max(0, Stan MAX − Aktualny stan). Pozycje bez spisu pomijane.
export function orderList(card, { vendor = null, overrides = {} } = {}) {
  const counts = card.stockCounts ?? {};
  return ORDER_CATALOG
    .filter((item) => (!vendor || item.vendor === vendor) && !isBlank(counts[item.id]))
    .map((item) => {
      const max = catalogMax(item, card.locationId, overrides);
      return { ...item, max, current: num(counts[item.id]), toOrder: Math.max(0, max - num(counts[item.id])) };
    });
}

// Walidacja pól dodanych z arkusza. Wszystkie są opcjonalne, aby starsze karty pozostały poprawne.
export function validateSheetFields(card) {
  const nonNegative = (value) => isBlank(value) || (Number.isFinite(Number(value)) && Number(value) >= 0);
  for (const key of ['cheeseStart', 'cheeseEnd', 'cashPayouts', 'cashTaken', 'openingCash']) {
    if (!nonNegative(card[key])) return 'Stany sera i kwoty kasetki muszą być nieujemne.';
  }
  if (card.doughStock !== undefined) {
    if (!card.doughStock || typeof card.doughStock !== 'object') return 'Nieprawidłowy stan ciasta.';
    for (const part of ['start', 'end', 'staff']) {
      const values = card.doughStock[part] ?? {};
      if (DOUGH_SIZES.some((size) => !isBlank(values[size])
        && (!Number.isInteger(Number(values[size])) || Number(values[size]) < 0))) {
        return 'Stany ciasta muszą być nieujemnymi liczbami całkowitymi.';
      }
    }
  }
  if (card.stockCounts !== undefined) {
    if (!card.stockCounts || typeof card.stockCounts !== 'object' || Array.isArray(card.stockCounts)) return 'Nieprawidłowy spis stanów.';
    const ids = new Set(ORDER_CATALOG.map((item) => item.id));
    for (const [id, value] of Object.entries(card.stockCounts)) {
      if (!ids.has(id)) return 'Spis zawiera nieznaną pozycję katalogu.';
      if (!nonNegative(value)) return 'Stany w spisie muszą być nieujemne.';
    }
  }
  for (const worker of card.workers ?? []) {
    if (!nonNegative(worker.advance)) return 'Zaliczka musi być nieujemna.';
    if (!nonNegative(worker.odometerStart) || !nonNegative(worker.odometerEnd)) return 'Przebieg musi być nieujemny.';
    if (!isBlank(worker.odometerStart) && !isBlank(worker.odometerEnd)
        && Number(worker.odometerEnd) < Number(worker.odometerStart)) {
      return 'Przebieg końcowy nie może być mniejszy niż początkowy.';
    }
    if (worker.ledger !== undefined) {
      if (!worker.ledger || typeof worker.ledger !== 'object') return 'Nieprawidłowy bilans kierowcy.';
      for (const { key } of [...DRIVER_LEDGER_PLUS, ...DRIVER_LEDGER_MINUS]) {
        if (!nonNegative(worker.ledger[key])) return 'Kwoty w bilansie kierowcy muszą być nieujemne.';
      }
    }
  }
  for (const sale of card.sales ?? []) {
    if (!isBlank(sale.count) && (!Number.isInteger(Number(sale.count)) || Number(sale.count) < 0)) {
      return 'Liczba zamówień musi być nieujemną liczbą całkowitą.';
    }
  }
  return null;
}

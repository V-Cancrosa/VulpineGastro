# VulpineGastro — Karta Dnia

Aplikacja PWA dla gastronomii z kilkoma punktami. Każdy punkt codziennie wypełnia **Kartę Dnia** (dotąd arkusz „Lista Dnia” w Google Sheets), a biuro widzi zsynchronizowane karty na żywo, tygodniówkę i wypłaty.

Aplikacja działa offline: karta zapisuje się lokalnie w przeglądarce (IndexedDB) i wysyła na serwer, gdy jest połączenie. Docelowo działa na **Cloudflare** (Worker + baza D1, logowanie przez Cloudflare Access); ten sam kod można też uruchomić lokalnie na Node z bazą SQLite.

> Status: prototyp. Logowanie zapewnia wyłącznie Cloudflare Access przed adresem aplikacji — serwera lokalnego nie wystawiaj do internetu. Szczegóły w sekcji [Ograniczenia](#ograniczenia).

## Cloudflare (produkcja)

| Element | Wartość |
|---|---|
| Worker | `vulpinegastro` (`src/worker.mjs`, konfiguracja `wrangler.jsonc`) |
| Adres | `https://vulpinegastro.vulpescancrosa.workers.dev` |
| Baza | D1 `vulpinegastro` (binding `DB`), schemat tworzy się sam przy pierwszym żądaniu |
| Pliki aplikacji | Workers Static Assets z `public/`; Worker obsługuje tylko `/api/*` |
| Logowanie | Cloudflare Access, aplikacja „VulpineGastro – Karta Dnia” (polityka „Tylko właściciel”) |

Wdrożenie z komputera z Node.js:

```powershell
npm.cmd install
npx.cmd wrangler login
npx.cmd wrangler deploy
```

Albo automatycznie: w panelu Cloudflare → Workers & Pages → `vulpinegastro` → Settings → Build połącz repozytorium GitHub; każdy merge do `main` wdraża nową wersję.

**Logowanie** odbywa się w samej aplikacji: login i hasło. Konta zakłada szef albo serwis w zakładce Biuro / menadżer → **Konta i dostęp**. Hasło nadane tam jest tymczasowe: przy pierwszym logowaniu trzeba ustawić własne (min. 8 znaków). Na komputerze punktu zaznacz „Zapamiętaj to urządzenie” — sesja trwa wtedy 30 dni, bez zaznaczenia 12 godzin. Po 5 błędnych hasłach konto blokuje się na 15 minut.

Cloudflare Access jest ustawiony na przepuszczanie (bypass) — ekran logowania to ekran aplikacji. Konto właściciela z `OWNER_EMAILS` działa dodatkowo przez token Access, jeśli Access zostanie znów włączony dla domeny.

## Role

| Rola | Co widzi i może |
|---|---|
| Punkt | tylko Kartę Dnia swojego punktu i jej grafik; bez zakładki biura (API odrzuca inne punkty i funkcje biura) |
| Menadżer | wszystkie punkty i biuro: grafik, tygodniówka, wypłaty, katalog |
| Szef | wszystko: biuro, wszystkie punkty i zarządzanie kontami |
| Serwis | wszystko: biuro, wszystkie punkty i zarządzanie kontami |
| Kierowca | tylko własna karta kierowcy na telefonie (logowanie kodem QR z punktu, bez hasła) |

Na komputerze punktu menadżer, szef albo serwis może się zalogować przyciskiem „Wyloguj” → własne konto, a potem z powrotem zalogować punkt.

## Kierowcy (kod QR, bez e-maili i SMS)

- Komputer punktu: zakładka **Kierowcy** na Karcie → wybór kierowcy → **Pokaż kod QR**. Kod jest jednorazowy i ważny 10 minut.
- Kierowca skanuje kod aparatem telefonu: telefon zostaje zalogowany na 30 dni (konto kierowcy widzi tylko swoją kartę), a skan zapisuje potwierdzenie obecności na punkcie.
- Biuro (panel **Kierowcy i auta**) może też pokazać kod QR albo skopiować jednorazowy link na 24 h (do wysłania SMS-em lub komunikatorem ręcznie).
- Telefon kierowcy: **start zmiany** (punkt, auto, sprawne / usterka z opisem, licznik opcjonalnie) i **koniec zmiany** (gdzie zostało auto, uwagi, licznik).
- Punkt widzi zmiany kierowców swojego dnia, biuro wszystkie z zakresu dat; usterki są podświetlone na czerwono.

## Uruchomienie lokalne

Wymagany Node.js **22.13+** (wbudowany moduł `node:sqlite`).

```powershell
npm.cmd install
npm.cmd test
npm.cmd start
```

Otwórz `http://localhost:4173`. Nie otwieraj `public\index.html` bezpośrednio z Eksploratora — aplikacja potrzebuje serwera (API i service worker).

| Zmienna | Domyślnie | Znaczenie |
|---|---|---|
| `PORT` | `4173` | port serwera |
| `HOST` | `0.0.0.0` | adres nasłuchiwania |
| `VULPINE_DB_PATH` | `data\vulpine.sqlite` | ścieżka bazy |
| `TLS_KEY_FILE`, `TLS_CERT_FILE` | — | HTTPS bezpośrednio w Node (oba naraz) |
| `MANAGER_EMAIL` | `vulpescancrosa@gmail.com` | odbiorca powiadomień o grafiku |
| `OWNER_EMAILS` | `vulpescancrosa@gmail.com` | konta serwisu z pełnym dostępem (po przecinku) |
| `VULPINE_LOCAL_USER` | pierwszy z `OWNER_EMAILS` | jako kto działa serwer lokalny bez logowania; `-` włącza ekran logowania loginem i hasłem |
| `SMTP_*` | — | wysyłka e-mail, patrz niżej |

Instalacja PWA na stanowiskach wymaga HTTPS (wyjątek: `localhost`) — przez `TLS_*` albo reverse proxy / Cloudflare z zaufanym certyfikatem.

Przy pierwszym uruchomieniu baza dostaje **katalog demonstracyjny**: 2 kucharzy, 2 osoby pomocy, 10 kierowców i 8 aut LPG z fikcyjnymi numerami `DEMO-…`. Stanowiska pobierają katalog z API i trzymają kopię do pracy offline.

## Karta Dnia

Sekcje odpowiadają arkuszowi „Lista Dnia”:

| Nr | Sekcja | Co zawiera |
|---|---|---|
| 01 | Kasetka | stan z poprzedniego dnia, przeliczona gotówka, weryfikujący kucharz, wypłaty z kasetki, kwota zabrana, **stan wirtualny** i różnica |
| 02 | Zespół i zmiana | ekipa z katalogu, wejście `GG:MM`, wyjście `RRRR-MM-DD GG:MM` (zmiana może przejść przez północ), auto i kontrola auta, kursy, plan z grafiku i spóźnienie |
| 03 | Tankowanie | LPG / benzyna / oba, kwoty, litry, faktura |
| 04 | Zakupy | dostawca, źródło środków, kupujący, dokument |
| 05 | Wyrabianie ciasta | wsady M / Ś / D |
| 06 | Sprzedaż | kanał (Na miejscu / wynos, E-Restaurant, Pyszne, Glovo, Bolt, Wolt, Uber, Strona WWW) × płatność (Gotówka, Karta, Zapłacone), kwota, ilość zamówień + zestawienie jak w arkuszu |
| 07 | Gotówka od szefów | wpłaty do punktu |
| 08 | Ser i ciasto — stany | ser start/koniec; ciasto: stan start, pizza prac., stan koniec, **Zeszło** = start + wsady − koniec |
| 09 | Bilans kierowców i zaliczki | kolumna na kierowcę: Wydawka, Gotówka, Jedzenie pr., Biedronka, Serwis auta, Parking, Zaliczka, Przebieg P./K.; **Do oddania** = (Wydawka + Gotówka + Jedzenie pr.) − (Biedronka + Serwis auta + Tankowanie + Parking + Zaliczka); zaliczki kuchni |
| 10 | Spis stanów i zamówienia | Makro, Gastromax, Ali-Baba, Opakowania (109 pozycji); **Zamówić** = Stan MAX − aktualny stan; przypomnienie w poniedziałki i piątki |

Kwoty wpisuje się z przecinkiem (`1 234,50`). Zamknięcie dnia wymaga przeliczonej kasetki zweryfikowanej przez kucharza z karty i godzin wyjścia wszystkich osób; zamknięta karta jest tylko do odczytu.

**Stan wirtualny kasetki** = stan z poprzedniego dnia + sprzedaż gotówkowa + gotówka od szefów − zaliczki − tankowania − wypłaty z kasetki − kwota zabrana − zakupy z kasy punktu / gotówki od klientów. To przybliżenie formuły z arkusza — do potwierdzenia.

### Stawki (dniówki)

- kucharz: 17 zł/h + 1 zł/h za każde pełne 500 zł utargu ponad 4000 zł,
- pomoc: 15 zł/h + 1 zł/h za każde pełne 1000 zł ponad 4000 zł,
- kierowca: 13 zł/h + 1 zł/h przy średniej co najmniej 3 kursów na godzinę.

## Biuro / menadżer

- podgląd kart z punktów na żywo (Server-Sent Events) ze szczegółami: kasetka, zespół, sprzedaż, zakupy, tankowania, bilans kierowców, ser i ciasto, pozycje do zamówienia,
- grafik i przydział aut (powiadomienie e-mail),
- katalog pracowników z telefonami (pod przyszłe SMS),
- raport tygodniowy pon–nd: druk A4 i eksport CSV do Excela,
- zatwierdzenie tygodniówki jako niezmienny snapshot; późniejsze zmiany kart są oznaczane jako niezgodne,
- rejestr wypłat (gotówka / przelew poza systemem) — system nie wysyła pieniędzy.

## Synchronizacja

Każda zmiana zapisuje się lokalnie i trafia do kolejki. Aplikacja ponawia wysyłkę po odzyskaniu połączenia. Równoczesna edycja tej samej karty na dwóch stanowiskach daje **konflikt** zamiast nadpisania — można pobrać wersję serwera albo świadomie nadpisać ją lokalną. Nie czyść danych witryny, dopóki kolejka nie jest pusta.

Service worker działa w trybie „najpierw sieć”: po aktualizacji stanowiska od razu dostają nową wersję, a offline korzystają z ostatniej pobranej.

## Powiadomienia e-mail

```powershell
$env:SMTP_HOST = "smtp.example.com"
$env:SMTP_PORT = "587"
$env:SMTP_SECURE = "false"
$env:SMTP_USER = "konto@example.com"
$env:SMTP_PASS = "haslo-aplikacji"
$env:SMTP_FROM = "Vulpine Pizza <konto@example.com>"
npm.cmd start
```

`SMTP_USER` i `SMTP_PASS` podaje się razem. Bez SMTP wiadomości czekają w kolejce widocznej u menadżera i wyślą się po skonfigurowaniu. Nie zapisuj haseł w repozytorium.

## Struktura

```
src/
  api.mjs             API (Request → Response), wspólne dla Node i Cloudflare; role i uprawnienia
  auth.mjs            weryfikacja tokenu Cloudflare Access
  passwords.mjs       hasła (PBKDF2) i tokeny sesji
  db.mjs              schemat bazy i adaptery node:sqlite / D1
  worker.mjs          Cloudflare Worker (D1 + Static Assets)
  server.mjs          lokalny serwer Node (pliki, API, podgląd na żywo SSE)
  domain.mjs          punkty, kanały, stawki, raport tygodniowy, walidacja karty
  demo-directory.mjs  katalog demonstracyjny pracowników i aut
  email.mjs           wysyłka SMTP (nodemailer)
public/
  index.html, style.css, app.js   interfejs PWA
  sheet-model.js      logika sekcji z arkusza (bez DOM; używana też przez serwer i testy)
  sheet-ui.js         panele sekcji z arkusza
  accounts-ui.js      role w interfejsie i panel „Konta i dostęp”
  format.js           polskie formaty liczb i dat
  sw.js, manifest.webmanifest, ikony
test/                 testy node --test
narzedzia/            osobne narzędzia niezwiązane z aplikacją (Dyrygent Dysków)
```

API (JSON): `GET /api/config`, `GET|PUT /api/cards/:punkt/:data`, `GET /api/cards?from&to`, `GET|POST /api/schedules`, `GET /api/notifications`, `POST /api/notifications/:id/retry`, `GET|POST /api/payroll-approvals`, `GET|POST /api/payouts`, `PUT /api/employees/:id`, `POST /api/login`, `POST /api/logout`, `POST /api/password`, `GET /api/users`, `PUT|DELETE /api/users/:login`, `GET /api/events` (SSE).

## Ograniczenia

- zatwierdzenie tygodniówki nadal zapisuje wpisane nazwisko, nie zalogowane konto,
- brak resetu hasła e-mailem — zapomniane hasło ustawia na nowo szef albo serwis,
- na Cloudflare brak wysyłki e-mail (kolejka czeka) i podglądu na żywo (jest odświeżanie co 20 s),
- brak kopii zapasowych i polityki retencji bazy,
- katalog pracowników i aut jest demonstracyjny,
- Stan MAX w spisie jest wspólny dla punktów (mechanizm nadpisań per punkt jest w `sheet-model.js`, bez UI),
- wygląd karty będzie dopasowany do układu arkusza w kolejnym etapie,
- kolejne etapy łańcucha z arkuszy: tygodniowa karta rozliczeniowa (kadry dzień po dniu, kwitki dla kierowców do druku) i arkusz szefów.

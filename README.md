# Vulpine Pizza

Prototypowa aplikacja offline-first do prowadzenia Kart Dnia w czterech punktach i podglądu danych w biurze. Interfejs jest instalowalną aplikacją webową (PWA) dla Windows; dane punktu zapisują się w lokalnym IndexedDB, a serwer utrwala zsynchronizowane wersje w SQLite.

## Uruchomienie

Wymagany jest Node.js 22.13 lub nowszy (wbudowany moduł `node:sqlite`).

```powershell
npm.cmd test
npm.cmd start
```

Nie otwieraj pliku `public\index.html` bezpośrednio z Eksploratora — serwer dostarcza API i zasoby aplikacji. Wejdź na `http://localhost:4173` po uruchomieniu `npm.cmd start`.

Serwer nasłuchuje domyślnie na porcie `4173`; baza powstaje w `data\vulpine.sqlite`. Zmienna `PORT` pozwala wybrać inny port, `HOST` adres nasłuchiwania, a `VULPINE_DB_PATH` ścieżkę bazy.

Przy pierwszym uruchomieniu bazy system tworzy wspólny katalog przykładowy: 2 kucharzy, 2 osoby pomocy, 10 kierowców i 8 aut LPG z unikalnymi, fikcyjnymi numerami `DEMO-…`. Katalog pozostaje ten sam po ponownym uruchomieniu serwera; wszystkie stanowiska pobierają go z API i zapisują lokalną kopię do pracy offline.

Na komputerze serwera otwórz `http://localhost:4173`. Na pozostałych stanowiskach użyj adresu serwera w sieci lokalnej. Instalacja PWA i service worker wymagają HTTPS (wyjątkiem jest `localhost`). Można skonfigurować HTTPS bezpośrednio przez `TLS_KEY_FILE` i `TLS_CERT_FILE` albo użyć firmowego reverse proxy. Zadbaj o certyfikat zaufany przez stanowiska.

## Działanie

- Każdy punkt prowadzi osobną Kartę Dnia z datą początku zmiany; zmiana może przejść przez północ.
- Kwoty wpisuje się z przecinkiem dziesiętnym (np. `1 234,50`); aplikacja wyświetla tysiące grupowane spacją i wartości dziesiętne zgodnie z formatem polskim. Przy tankowaniu LPG i benzyny można wprowadzić osobną kwotę i liczbę litrów dla każdego rodzaju paliwa.
- Karta Dnia sama określa datę zmiany. Ekipę dodaje się w wierszu roli, wyszukując osobę z katalogu firmy; wpisuje się tylko godzinę wejścia w formacie 24-godzinnym `GG:MM`. Koniec pracy wpisuje się jako data i `GG:MM` (np. `2026-11-19 02:00`) przy pracowniku lub uzupełnia później.
- Menadżer może zaplanować pracownika na punkt i datę, ustawić planowaną godzinę wejścia oraz przypisać auto kierowcy. Po wyborze pracownika z grafiku Karta Dnia pokazuje plan i ewentualne spóźnienie; wpis rzeczywistego wejścia nadal można skorygować.
- Grafiki i przydziały aut wysyłają powiadomienie e-mail na `vulpescancrosa@gmail.com`. Serwer potrzebuje konfiguracji SMTP; bez niej wiadomości pozostają w widocznej kolejce i nie są wysyłane. Numery telefonów można uzupełnić w katalogu pracowników, ale integracja SMS nie jest jeszcze skonfigurowana ani używana.
- Zmiana liczby kursów kierowcy jest dostępna po wpisaniu końca jego pracy.
- Zmiany zapisują się lokalnie i trafiają do kolejki synchronizacji. Aplikacja ponawia wysyłkę po odzyskaniu połączenia, a karty zsynchronizowane są widoczne w biurze na żywo.
- Zamknięcie dnia zapisuje kartę i uruchamia synchronizację. Dla automatycznej wysyłki do godz. 6:00 aplikacja na stanowisku musi pozostać uruchomiona oraz mieć połączenie z serwerem; po wyłączeniu komputera lub braku sieci zapis zostanie wysłany po ponownym uruchomieniu/odzyskaniu połączenia.
- Konkurencyjna edycja tej samej karty zwraca konflikt zamiast nadpisywać dane. Użytkownik może pobrać wersję serwera albo — po potwierdzeniu — wysłać lokalną wersję.
- Raport tygodniowy obejmuje poniedziałek–niedzielę. Drukowanie otwiera standardowy dialog drukowania przeglądarki; eksport CSV można otworzyć w Excelu.
- Menadżer może zapisać niezmienny snapshot zatwierdzonej tygodniówki. Wymaga to zamknięcia zsynchronizowanych kart i godzin wyjścia wszystkich osób; późniejsze zmiany są oznaczane jako niezgodne z zatwierdzonym snapshotem. Po zatwierdzeniu można rejestrować faktycznie zrealizowane wypłaty gotówką lub poza systemem przelewem. Kwota wynika ze snapshotu, a system nie wysyła pieniędzy.
- Reguły wyliczeń: kucharz 17 zł/h +1 zł/h za każde pełne 500 zł utargu ponad 4000 zł; pomoc 15 zł/h +1 zł/h za każde pełne 1000 zł ponad 4000 zł; kierowca 13 zł/h +1 zł/h w danym dniu przy średniej co najmniej 3 kursów na godzinę pracy. Wypłata nie jest wykonywana automatycznie.

### Powiadomienia e-mail

Ustaw zmienne środowiskowe serwera przed `npm.cmd start`. Nie zapisuj haseł SMTP w repozytorium:

```powershell
$env:SMTP_HOST = "smtp.example.com"
$env:SMTP_PORT = "587"
$env:SMTP_SECURE = "false"
$env:SMTP_USER = "konto@example.com"
$env:SMTP_PASS = "haslo-aplikacji"
$env:SMTP_FROM = "Vulpine Pizza <konto@example.com>"
npm.cmd start
```

`SMTP_USER` i `SMTP_PASS` muszą być podane razem; `SMTP_FROM` może być pominięte, jeśli ustawiono `SMTP_USER`. Odbiorcę można zmienić zmienną `MANAGER_EMAIL`; domyślnie jest to adres wskazany powyżej. Wiadomości oczekujące zostaną wysłane po uruchomieniu serwera z poprawnym SMTP, a nieudane można ponowić w widoku menadżera. Numery wygenerowane dla katalogu demonstracyjnego są puste — należy wpisać i zapisać prawdziwe numery kontaktowe przed przyszłą integracją SMS.

## Ważne ograniczenia prototypu

Ta wersja nie ma logowania, kontroli uprawnień, mechanizmu kopii zapasowych ani wykonywania wypłat. Zatwierdzenie tygodniówki zapisuje wpisane nazwisko bez weryfikacji tożsamości. Nie wystawiaj serwera do publicznego internetu; przed użyciem produkcyjnym dodaj uwierzytelnianie, role, kopie zapasowe, politykę retencji oraz uzgodnij układ importu do istniejącego arkusza i wydruku. Dane przeglądarki są lokalne dla danego profilu/komputera; nie czyść danych witryny, dopóki kolejka nie zostanie zsynchronizowana.

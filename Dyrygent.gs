// Dyrygent Dysków — wygenerowane przez dyrygent/build.js. Nie edytuj ręcznie.
// Funkcje do uruchamiania: spis, wykonaj, cofnij.

// ===== kolumny.js =====
// Dyrygent Dysków: stałe wspólne dla całego skryptu.
// Uwaga: w plikach src używamy `var` i `function`, bo Apps Script łączy pliki w jeden zasięg globalny.

var KOLUMNY_PLIKI = ['konto', 'id', 'nazwa', 'typ', 'rozmiar', 'zmodyfikowano', 'folder_teraz',
  'id_folderu_teraz', 'luzem', 'duplikat_z', 'folder_docelowy', 'uzasadnienie', 'decyzja', 'status'];
var KOLUMNY_DZIENNIK = ['czas', 'konto', 'akcja', 'id', 'nazwa', 'skad_id', 'skad_sciezka',
  'dokad_id', 'dokad_sciezka', 'cofnieto'];
var KOLUMNY_KONTA = ['konto', 'ostatni_spis', 'ostatnie_wykonanie'];

var K = {};
KOLUMNY_PLIKI.forEach(function (nazwa, i) { K[nazwa] = i; });
var KD = {};
KOLUMNY_DZIENNIK.forEach(function (nazwa, i) { KD[nazwa] = i; });

var MIME_FOLDER = 'application/vnd.google-apps.folder';
var POZA_MOJ_DYSK = '(poza Mój Dysk)';
var STATUS = {
  PRZENIESIONY: 'przeniesiony',
  RUSZONY: 'pominięty: plik ruszony od spisu',
  PUSTY: 'pusty (brak własnych plików)'
};

function blad(opis) {
  return 'błąd: ' + opis;
}

// ===== sciezki.js =====
// Dyrygent Dysków: operacje na ścieżkach. '/' oznacza Mój Dysk.

function normalizujSciezke(s) {
  var czesci = String(s == null ? '' : s).trim().split('/')
    .map(function (c) { return c.trim(); })
    .filter(function (c) { return c !== ''; });
  return '/' + czesci.join('/');
}

function polaczSciezke(rodzic, nazwa) {
  return rodzic === '/' ? '/' + nazwa : rodzic + '/' + nazwa;
}

function czyWewnatrz(sciezka, folder) {
  if (folder === '/') return true;
  return sciezka === folder || sciezka.indexOf(folder + '/') === 0;
}

function zbudujMapeFolderow(foldery) {
  var mapa = {};
  foldery.forEach(function (f) { mapa[f.id] = { nazwa: f.nazwa, rodzicId: f.rodzicId }; });
  return mapa;
}

function sciezkaFolderu(id, mapa, rootId) {
  var nazwy = [];
  var widziane = {};
  var biezacy = id;
  while (biezacy !== rootId) {
    var f = mapa[biezacy];
    if (!f || widziane[biezacy]) return POZA_MOJ_DYSK;
    widziane[biezacy] = true;
    nazwy.unshift(f.nazwa);
    biezacy = f.rodzicId;
  }
  return '/' + nazwy.join('/');
}

// Ciągłe zakresy indeksów, od końca: do usuwania wierszy arkusza bez przesuwania jeszcze nieusuniętych.
function bloki(indeksy) {
  var posortowane = indeksy.slice().sort(function (a, b) { return b - a; });
  var wynik = [];
  posortowane.forEach(function (i) {
    var ostatni = wynik[wynik.length - 1];
    if (ostatni && ostatni.start === i + 1) { ostatni.start = i; ostatni.n++; } else { wynik.push({ start: i, n: 1 }); }
  });
  return wynik;
}

// ===== spis.js =====
// Dyrygent Dysków: budowanie wierszy spisu i oznaczenia (duplikaty, puste foldery).

function wierszSpisu(meta, konto, mapa, rootId) {
  var w = KOLUMNY_PLIKI.map(function () { return ''; });
  w[K.konto] = konto;
  w[K.id] = meta.id;
  w[K.nazwa] = meta.nazwa;
  w[K.typ] = meta.typ;
  w[K.rozmiar] = meta.rozmiar;
  w[K.zmodyfikowano] = meta.zmodyfikowano && typeof meta.zmodyfikowano.toISOString === 'function' ? meta.zmodyfikowano.toISOString() : String(meta.zmodyfikowano || '');
  w[K.folder_teraz] = sciezkaFolderu(meta.rodzicId, mapa, rootId);
  w[K.id_folderu_teraz] = meta.rodzicId;
  w[K.luzem] = meta.rodzicId === rootId ? 'TAK' : '';
  return w;
}

function oznaczDuplikaty(wiersze) {
  var pierwszy = {};
  wiersze.forEach(function (w) {
    if (w[K.typ] === MIME_FOLDER) return;
    var klucz = w[K.nazwa] + '\u0000' + w[K.rozmiar];
    if (pierwszy[klucz] === undefined) {
      pierwszy[klucz] = w[K.id];
    } else {
      w[K.duplikat_z] = pierwszy[klucz];
    }
  });
}

function oznaczPuste(wiersze) {
  var rodzice = {};
  wiersze.forEach(function (w) { rodzice[w[K.id_folderu_teraz]] = true; });
  wiersze.forEach(function (w) {
    if (w[K.typ] === MIME_FOLDER && !rodzice[w[K.id]]) w[K.status] = STATUS.PUSTY;
  });
}

// Przenosi niewykonany plan (cel, uzasadnienie, decyzja) ze starego spisu do nowego, po id.
function przeniesPlan(stare, nowe) {
  var plan = {};
  stare.forEach(function (w) {
    if (String(w[K.status]) !== '' && w[K.status] !== STATUS.PUSTY) return;
    plan[w[K.id]] = w;
  });
  nowe.forEach(function (w) {
    var s = plan[w[K.id]];
    if (!s) return;
    w[K.folder_docelowy] = s[K.folder_docelowy];
    w[K.uzasadnienie] = s[K.uzasadnienie];
    w[K.decyzja] = s[K.decyzja];
  });
}

// Usuwa powtórzone wiersze tego samego id (np. po przerwanym spisie), zostawia pierwszy.
function bezPowtorzen(wiersze) {
  var widziane = {};
  return wiersze.filter(function (w) {
    if (widziane[w[K.id]]) return false;
    widziane[w[K.id]] = true;
    return true;
  });
}

// ===== plan.js =====
// Dyrygent Dysków: z wierszy arkusza i decyzji użytkownika wybiera zadania przeniesienia.

function celZDecyzji(decyzja, folderDocelowy) {
  var d = String(decyzja == null ? '' : decyzja).trim();
  var mala = d.toLowerCase();
  if (mala === '' || mala === 'nie') return { cel: null, blad: null };
  if (mala === 'ok') {
    if (String(folderDocelowy == null ? '' : folderDocelowy).trim() === '') {
      return { cel: null, blad: 'OK bez folderu docelowego' };
    }
    return { cel: normalizujSciezke(folderDocelowy), blad: null };
  }
  if (d.indexOf('/') !== -1) return { cel: normalizujSciezke(d), blad: null };
  return { cel: null, blad: 'nieznana decyzja' };
}

function wybierzZadania(wiersze, konto) {
  var kandydaci = [];
  var bledy = [];

  wiersze.forEach(function (w, i) {
    if (w[K.konto] !== konto) return;
    if (String(w[K.status]) !== '' && w[K.status] !== STATUS.PUSTY) return;
    var r = celZDecyzji(w[K.decyzja], w[K.folder_docelowy]);
    if (r.blad) { bledy.push({ wiersz: i, status: blad(r.blad) }); return; }
    if (!r.cel) return;
    kandydaci.push({
      wiersz: i,
      id: w[K.id],
      nazwa: w[K.nazwa],
      czyFolder: w[K.typ] === MIME_FOLDER,
      skadId: w[K.id_folderu_teraz],
      skadSciezka: w[K.folder_teraz],
      cel: r.cel
    });
  });

  // Rodzic każdego folderu tego konta — konflikty wykrywamy po przodkach (działa też poza Mój Dysk).
  var rodzicFolderu = {};
  wiersze.forEach(function (w) {
    if (w[K.konto] === konto && w[K.typ] === MIME_FOLDER) rodzicFolderu[w[K.id]] = w[K.id_folderu_teraz];
  });

  // Foldery przenoszone w całości — do wykrywania konfliktów.
  var przenoszone = {};
  var sciezkiPrzenoszonych = [];
  kandydaci.forEach(function (z) {
    if (!z.czyFolder) return;
    var pelna = polaczSciezke(z.skadSciezka, z.nazwa);
    if (czyWewnatrz(z.cel, pelna)) {
      z.odrzucone = true;
      bledy.push({ wiersz: z.wiersz, status: blad('cel wewnątrz przenoszonego folderu') });
      return;
    }
    przenoszone[z.id] = z.nazwa;
    sciezkiPrzenoszonych.push({ pelna: pelna, nazwa: z.nazwa });
  });

  var foldery = [];
  var pliki = [];
  kandydaci.forEach(function (z) {
    if (z.odrzucone) return;
    var konflikt = przenoszonyPrzodek_(z.skadId, rodzicFolderu, przenoszone);
    if (konflikt === null) {
      // zapas: po ścieżce, gdy łańcuch folderów w spisie jest niepełny
      var poSciezce = sciezkiPrzenoszonych.filter(function (f) { return czyWewnatrz(z.skadSciezka, f.pelna); })[0];
      if (poSciezce) konflikt = poSciezce.nazwa;
    }
    if (konflikt !== null) {
      bledy.push({ wiersz: z.wiersz, status: blad('konflikt z przeniesieniem folderu ' + konflikt) });
      return;
    }
    (z.czyFolder ? foldery : pliki).push(z);
  });

  bledy.sort(function (a, b) { return a.wiersz - b.wiersz; });
  return { zadania: foldery.concat(pliki), bledy: bledy };
}

// Nazwa najbliższego przodka (licząc od folderu-rodzica), który jest przenoszony w całości, albo null.
function przenoszonyPrzodek_(rodzicId, rodzicFolderu, przenoszone) {
  var widziane = {};
  var biezacy = rodzicId;
  while (biezacy && !widziane[biezacy]) {
    if (Object.prototype.hasOwnProperty.call(przenoszone, biezacy)) return przenoszone[biezacy];
    widziane[biezacy] = true;
    biezacy = rodzicFolderu[biezacy];
  }
  return null;
}

// ===== wykonaj.js =====
// Dyrygent Dysków: wykonanie zadań przeniesienia przez interfejs `drive`:
//   rootId(), rodzicId(id), przenies(id, czyFolder, folderId),
//   znajdzPodfolder(rodzicId, nazwa), utworzFolder(rodzicId, nazwa)

function zapewnijSciezke(sciezka, drive, cache) {
  var s = normalizujSciezke(sciezka);
  if (cache[s]) return cache[s];
  var id = drive.rootId();
  var biezaca = '/';
  s.split('/').filter(function (c) { return c !== ''; }).forEach(function (nazwa) {
    biezaca = polaczSciezke(biezaca, nazwa);
    if (cache[biezaca]) { id = cache[biezaca]; return; }
    id = drive.znajdzPodfolder(id, nazwa) || drive.utworzFolder(id, nazwa);
    cache[biezaca] = id;
  });
  cache[s] = id;
  return id;
}

function wykonajZadania(zadania, drive, opcje) {
  var wyniki = [];
  var dziennik = [];
  var cache = {};
  // poKazdym(wynik, wpisDziennika|null) — adapter zapisuje od razu, żeby żaden ruch nie został bez śladu.
  function zapisz(wynik, wpis) {
    wyniki.push(wynik);
    if (wpis) dziennik.push(wpis);
    if (opcje.poKazdym) opcje.poKazdym(wynik, wpis);
  }
  for (var i = 0; i < zadania.length; i++) {
    if (!opcje.czyZdaze()) return { wyniki: wyniki, dziennik: dziennik, zostalo: zadania.length - i };
    var z = zadania[i];
    try {
      if (drive.rodzicId(z.id) !== z.skadId) {
        zapisz({ wiersz: z.wiersz, id: z.id, status: STATUS.RUSZONY }, null);
        continue;
      }
      var celId = zapewnijSciezke(z.cel, drive, cache);
      drive.przenies(z.id, z.czyFolder, celId);
      zapisz({ wiersz: z.wiersz, id: z.id, status: STATUS.PRZENIESIONY },
        [opcje.teraz(), opcje.konto, 'przeniesienie', z.id, z.nazwa, z.skadId, z.skadSciezka, celId, z.cel, '']);
    } catch (e) {
      zapisz({ wiersz: z.wiersz, id: z.id, status: blad(e && e.message ? e.message : String(e)) }, null);
    }
  }
  return { wyniki: wyniki, dziennik: dziennik, zostalo: 0 };
}

// ===== cofnij.js =====
// Dyrygent Dysków: cofanie przeniesień zapisanych w zakładce Dziennik.

function zadaniaCofniecia(dziennik, konto, odKiedy) {
  var zadania = [];
  dziennik.forEach(function (w, i) {
    if (w[KD.akcja] !== 'przeniesienie' || w[KD.konto] !== konto) return;
    if (String(w[KD.cofnieto]) !== '' || String(w[KD.czas]) < String(odKiedy)) return;
    zadania.push({
      indeks: i,
      id: w[KD.id],
      nazwa: w[KD.nazwa],
      czyFolder: false,
      skadId: w[KD.dokad_id],
      skadSciezka: w[KD.dokad_sciezka],
      celId: w[KD.skad_id],
      cel: w[KD.skad_sciezka]
    });
  });
  return zadania.reverse();
}

function wykonajCofniecie(zadania, drive, opcje) {
  var dziennik = [];
  var oznaczCofniete = [];
  var pominiete = [];
  for (var i = 0; i < zadania.length; i++) {
    if (!opcje.czyZdaze()) {
      return { dziennik: dziennik, oznaczCofniete: oznaczCofniete, pominiete: pominiete, zostalo: zadania.length - i };
    }
    var z = zadania[i];
    try {
      if (drive.rodzicId(z.id) !== z.skadId) {
        pominiete.push({ indeks: z.indeks, powod: STATUS.RUSZONY });
        continue;
      }
      drive.przenies(z.id, z.czyFolder, z.celId);
      oznaczCofniete.push(z.indeks);
      dziennik.push([opcje.teraz(), opcje.konto, 'cofnięcie', z.id, z.nazwa, z.skadId, z.skadSciezka, z.celId, z.cel, '']);
    } catch (e) {
      pominiete.push({ indeks: z.indeks, powod: blad(e && e.message ? e.message : String(e)) });
    }
  }
  return { dziennik: dziennik, oznaczCofniete: oznaczCofniete, pominiete: pominiete, zostalo: 0 };
}

// ===== gas.js =====
// Dyrygent Dysków: adapter Google Apps Script. Funkcje do uruchamiania: spis, wykonaj, cofnij, cofnijOd.

var ID_ARKUSZA = '18s6dv4tNPvUPZf3pwTs5XHolgcLfsy1-6MH_q04brTY';
var BUDZET_MS = 5 * 60 * 1000;
var ZAPYTANIE_WLASNE = "'me' in owners and trashed = false";
var PARTIA = 200;

// ---------- pomocnicze ----------

function konto_() { return Session.getEffectiveUser().getEmail(); }
function teraz_() { return new Date().toISOString(); }
function log_(tekst) { Logger.log(tekst); }

function zegar_() {
  var start = Date.now();
  return function () { return Date.now() - start < BUDZET_MS; };
}

function zakladka_(nazwa) {
  var sh = SpreadsheetApp.openById(ID_ARKUSZA).getSheetByName(nazwa);
  if (!sh) throw new Error('Brak zakładki „' + nazwa + '” w arkuszu sterującym');
  return sh;
}

function wartosc_(v) {
  return v && typeof v.toISOString === 'function' ? v.toISOString() : v;
}

function wczytaj_(sh, ileKolumn) {
  var n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, ileKolumn).getValues().map(function (w) { return w.map(wartosc_); });
}

function dopisz_(sh, wiersze, ileKolumn) {
  if (!wiersze.length) return;
  sh.getRange(sh.getLastRow() + 1, 1, wiersze.length, ileKolumn).setValues(wiersze);
}

function ustawKonto_(kolumna, wartosc) {
  var sh = zakladka_('Konta');
  var konto = konto_();
  var dane = wczytaj_(sh, KOLUMNY_KONTA.length);
  var kol = KOLUMNY_KONTA.indexOf(kolumna);
  for (var i = 0; i < dane.length; i++) {
    if (dane[i][0] === konto) { sh.getRange(i + 2, kol + 1).setValue(wartosc); return; }
  }
  var nowy = KOLUMNY_KONTA.map(function () { return ''; });
  nowy[0] = konto;
  nowy[kol] = wartosc;
  dopisz_(sh, [nowy], KOLUMNY_KONTA.length);
}

function odczytajKonto_(kolumna) {
  var konto = konto_();
  var dane = wczytaj_(zakladka_('Konta'), KOLUMNY_KONTA.length);
  var kol = KOLUMNY_KONTA.indexOf(kolumna);
  for (var i = 0; i < dane.length; i++) if (dane[i][0] === konto) return String(dane[i][kol] || '');
  return '';
}

function pierwszyRodzic_(element) {
  var it = element.getParents();
  return it.hasNext() ? it.next().getId() : '';
}

// ---------- interfejs `drive` dla wykonaj.js / cofnij.js ----------

function drive_() {
  var root = null;
  function element(id, czyFolder) {
    if (czyFolder) return DriveApp.getFolderById(id);
    try { return DriveApp.getFileById(id); } catch (e) { return DriveApp.getFolderById(id); }
  }
  return {
    rootId: function () { if (!root) root = DriveApp.getRootFolder().getId(); return root; },
    rodzicId: function (id) { return pierwszyRodzic_(element(id, false)); },
    przenies: function (id, czyFolder, folderId) { element(id, czyFolder).moveTo(DriveApp.getFolderById(folderId)); },
    znajdzPodfolder: function (rodzicId, nazwa) {
      var it = DriveApp.getFolderById(rodzicId).getFoldersByName(nazwa);
      while (it.hasNext()) { var f = it.next(); if (!f.isTrashed()) return f.getId(); }
      return null;
    },
    utworzFolder: function (rodzicId, nazwa) { return DriveApp.getFolderById(rodzicId).createFolder(nazwa).getId(); }
  };
}

// ---------- zapisy do arkusza po id (wiersze mogą się przesuwać, gdy inne konta robią spis) ----------

var DOPISEK_STARY = ' (stary spis)';

function usunWiersze_(sh, indeksy) {
  bloki(indeksy).forEach(function (b) { sh.deleteRows(b.start + 2, b.n); });
}

function zapiszStatus_(sh, konto, id, status) {
  var n = sh.getLastRow() - 1;
  if (n < 1) return;
  var klucze = sh.getRange(2, K.konto + 1, n, 2).getValues(); // konto, id
  for (var i = 0; i < klucze.length; i++) {
    if (klucze[i][0] === konto && klucze[i][1] === id) { sh.getRange(i + 2, K.status + 1).setValue(status); return; }
  }
}

// ---------- spis ----------

function spis() {
  var props = PropertiesService.getUserProperties();
  var faza = props.getProperty('spis_faza') || 'start';
  var token = props.getProperty('spis_token');
  var konto = konto_();
  var czyZdaze = zegar_();
  var sh = zakladka_('Pliki');
  var ile = KOLUMNY_PLIKI.length;
  var rootId = DriveApp.getRootFolder().getId();

  while (true) {
    if (faza === 'start') {
      // Stary spis tego konta zostaje oznaczony (nie usunięty), żeby przenieść z niego niewykonany plan.
      var stare = [];
      wczytaj_(sh, ile).forEach(function (w, i) { if (w[K.konto] === konto) stare.push(i); });
      bloki(stare).forEach(function (b) {
        var wart = [];
        for (var j = 0; j < b.n; j++) wart.push([konto + DOPISEK_STARY]);
        sh.getRange(b.start + 2, K.konto + 1, b.n, 1).setValues(wart);
      });
      faza = 'foldery';
      token = null;
      props.setProperty('spis_faza', faza);
      props.deleteProperty('spis_token');
      continue;
    }

    if (faza === 'foldery' || faza === 'pliki') {
      var czyFoldery = faza === 'foldery';
      var mapa = czyFoldery ? {} : mapaZArkusza_(sh, konto);
      var it = token
        ? (czyFoldery ? DriveApp.continueFolderIterator(token) : DriveApp.continueFileIterator(token))
        : (czyFoldery ? DriveApp.searchFolders(ZAPYTANIE_WLASNE) : DriveApp.searchFiles(ZAPYTANIE_WLASNE));
      var partia = [];
      var zrzuc = function () {
        dopisz_(sh, partia, ile);
        partia = [];
        props.setProperty('spis_token', it.getContinuationToken());
      };
      while (it.hasNext()) {
        if (!czyZdaze()) {
          zrzuc();
          log_('Nie zdążyłem — uruchom spis ponownie (faza: ' + faza + ').');
          return;
        }
        var e = it.next();
        partia.push(wierszSpisu({
          id: e.getId(),
          nazwa: e.getName(),
          typ: czyFoldery ? MIME_FOLDER : e.getMimeType(),
          rozmiar: czyFoldery ? 0 : e.getSize(),
          zmodyfikowano: e.getLastUpdated(),
          rodzicId: pierwszyRodzic_(e)
        }, konto, mapa, rootId));
        if (partia.length >= PARTIA) zrzuc();
      }
      dopisz_(sh, partia, ile);
      faza = czyFoldery ? 'pliki' : 'koniec';
      token = null;
      props.setProperty('spis_faza', faza);
      props.deleteProperty('spis_token');
      if (!czyZdaze()) { log_('Nie zdążyłem — uruchom spis ponownie (faza: ' + faza + ').'); return; }
      continue;
    }

    // faza 'koniec': bez powtórzeń, ścieżki od nowa, plan ze starego spisu, duplikaty, puste foldery
    var dane = wczytaj_(sh, ile);
    var indeksyStare = [], indeksyNowe = [];
    dane.forEach(function (w, i) {
      if (w[K.konto] === konto + DOPISEK_STARY) indeksyStare.push(i);
      else if (w[K.konto] === konto) indeksyNowe.push(i);
    });
    var stareWiersze = indeksyStare.map(function (i) { return dane[i]; });
    var moje = bezPowtorzen(indeksyNowe.map(function (i) { return dane[i].slice(); }));
    var mapaKoncowa = mapaZArkusza_(sh, konto, moje);
    moje.forEach(function (w) {
      w[K.folder_teraz] = sciezkaFolderu(w[K.id_folderu_teraz], mapaKoncowa, rootId);
      w[K.luzem] = w[K.id_folderu_teraz] === rootId ? 'TAK' : '';
      w[K.duplikat_z] = '';
      w[K.status] = '';
    });
    przeniesPlan(stareWiersze, moje);
    oznaczDuplikaty(moje);
    oznaczPuste(moje);
    usunWiersze_(sh, indeksyStare.concat(indeksyNowe));
    dopisz_(sh, moje, ile);
    ustawKonto_('ostatni_spis', teraz_());
    props.deleteProperty('spis_faza');
    props.deleteProperty('spis_token');
    log_('Spis zakończony: ' + moje.length + ' pozycji dla ' + konto + '.');
    return;
  }
}

function mapaZArkusza_(sh, konto, dane) {
  var wiersze = dane || wczytaj_(sh, KOLUMNY_PLIKI.length);
  return zbudujMapeFolderow(wiersze
    .filter(function (w) { return w[K.konto] === konto && w[K.typ] === MIME_FOLDER; })
    .map(function (w) { return { id: w[K.id], nazwa: w[K.nazwa], rodzicId: w[K.id_folderu_teraz] }; }));
}

// ---------- wykonaj ----------

function wykonaj() {
  var sh = zakladka_('Pliki');
  var shDziennik = zakladka_('Dziennik');
  zakladka_('Konta');
  var props = PropertiesService.getUserProperties();
  var start = props.getProperty('wykonaj_start') || teraz_();
  props.setProperty('wykonaj_start', start);
  var konto = konto_();
  var dane = wczytaj_(sh, KOLUMNY_PLIKI.length);

  var plan = wybierzZadania(dane, konto);
  plan.bledy.forEach(function (b) { zapiszStatus_(sh, konto, dane[b.wiersz][K.id], b.status); });
  var r = wykonajZadania(plan.zadania, drive_(), {
    konto: konto,
    teraz: teraz_,
    czyZdaze: zegar_(),
    poKazdym: function (wynik, wpis) {
      if (wpis) dopisz_(shDziennik, [wpis], KOLUMNY_DZIENNIK.length);
      zapiszStatus_(sh, konto, wynik.id, wynik.status);
    }
  });
  ustawKonto_('ostatnie_wykonanie', start);

  var policz = function (warunek) { return r.wyniki.filter(function (x) { return warunek(x.status); }).length; };
  log_('Przeniesione: ' + policz(function (s) { return s === STATUS.PRZENIESIONY; }) +
    ', pominięte: ' + policz(function (s) { return s === STATUS.RUSZONY; }) +
    ', błędy: ' + (plan.bledy.length + policz(function (s) { return s.indexOf('błąd') === 0; })) +
    ', zostało: ' + r.zostalo + '.');
  if (r.zostalo > 0) {
    log_('Nie zdążyłem — uruchom wykonaj ponownie.');
  } else {
    props.deleteProperty('wykonaj_start');
  }
}

// ---------- cofnij ----------

function cofnij() {
  var od = odczytajKonto_('ostatnie_wykonanie');
  if (!od) { log_('Brak zapisanego wykonania do cofnięcia.'); return; }
  cofnijOd(od);
}

function cofnijOd(odKiedy) {
  var konto = konto_();
  var sh = zakladka_('Dziennik');
  var dane = wczytaj_(sh, KOLUMNY_DZIENNIK.length);
  var zadania = zadaniaCofniecia(dane, konto, String(odKiedy));
  var r = wykonajCofniecie(zadania, drive_(), { konto: konto, teraz: teraz_, czyZdaze: zegar_() });
  var czas = teraz_();
  r.oznaczCofniete.forEach(function (i) { sh.getRange(i + 2, KD.cofnieto + 1).setValue(czas); });
  dopisz_(sh, r.dziennik, KOLUMNY_DZIENNIK.length);
  log_('Cofnięte: ' + r.oznaczCofniete.length + ', pominięte: ' + r.pominiete.length + ', zostało: ' + r.zostalo + '.');
  r.pominiete.forEach(function (p) { log_('  pominięto wiersz dziennika ' + (p.indeks + 2) + ': ' + p.powod); });
  if (r.zostalo > 0) log_('Nie zdążyłem — uruchom cofnij ponownie.');
}

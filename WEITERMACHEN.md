# WEITERMACHEN – Übergabe für ein neues Chatfenster

> **So startest du neu:** Neues Chatfenster öffnen, als Arbeitsordner `C:\Users\lstegmaier\Desktop\CB` wählen
> und folgenden Satz schicken:
>
> **„Lies bitte zuerst `C:\Users\lstegmaier\Desktop\CB\WEITERMACHEN.md` und `versionen\VERSIONEN.md`.
> Das ist mein Projekt Campblick, wir machen genau dort weiter.“**

Stand dieser Übergabe: **03.11.2026**

---

## 1. Was die App ist

**Campblick / LS Dashboard** – eine Web-App (eine einzelne HTML-Datei) für das iPhone, die im Wohnmobil
„FIETE“ per Bluetooth LE die Werte mehrerer Geräte live anzeigt, statt drei Hersteller-Apps zu öffnen:

| Karte | Gerät | Stand |
|---|---|---|
| Gas | Gasolina-Füllstandssensor („UTS Tank Sensor“ / „@UTS…“) | ✅ live, mit Hersteller-App abgeglichen |
| Batterie | Snettbox („Snettbox-…“) | ✅ live: Ladestand + Lade-/Entladeleistung |
| Temperatur | kommt über die Snettbox (12-V-Seite), kein eigenes Gerät | ✅ live |
| Solar | Dometic/Büttner SC330 MPPT („SC330…“) | ❌ Datenformat unbekannt |

Kein Server, keine Cloud: Die Messwerte gehen direkt Gerät → iPhone. Nur die Seite selbst liegt online.

## 2. Aktueller Stand (03.11.2026)

- **Arbeitsstand: v1.2-Entwurf** (Fußzeile „LS Dashboard v1.2-Entwurf“).
- **Online = lokal**: https://177782628.github.io/campblick/ ist identisch mit dem letzten Commit `b68cb42`.
- Gesicherte Versionen: **v1.0** und **v1.1** in `versionen/` (schreibgeschützt), v1.1 auch als Git-Tag.
- **v1.2 ist noch NICHT als feste Version gesichert.** Offene Frage an den Nutzer: Soll der jetzige Stand
  als v1.2 gesichert werden (`.\build.ps1 -Version v1.2`, Fußzeile dann „v1.2“)?
- **GitHub: PC ist abgemeldet.** Zum Hochladen neue Anmeldung per Gerätecode nötig (siehe Abschnitt 7).
- Nutzer-Feedback zuletzt: Abstand oben im Bluetooth Browser + Knopf „↻“ funktionieren
  **„perfekt – bitte genau so lassen“**. Daran nichts mehr ändern.

### Was im v1.2-Entwurf gegenüber v1.1 neu ist
- Automatischer Ausgleich, wenn der Bluetooth Browser die Seite nach dem Scrollen 62 px unter die
  Kameraaussparung schiebt (richtet sich nach ca. 1 s selbst aus).
- Knopf **„↻“** rechts neben „Bluetooth-Hinweise“: klappt die Hinweise unsichtbar auf/zu und springt nach oben
  → Ansicht sofort wieder richtig. Messwerte/Verbindungen bleiben unberührt.
- „Bluetooth-Hinweise“ aufgeräumt: Statuszeile, eingeklappte **„Entwicklerinfos“** (Abstand oben, Verbindung),
  vier Kurz-Tipps (Camper, Geräte, Tipp, Aktualisierung).

## 3. Ordner und Dateien

```
C:\Users\lstegmaier\Desktop\CB\
├─ WEITERMACHEN.md          ← diese Datei
├─ camper-dashboard.html     ← Quelle: Aufbau + CSS
├─ camper-bluetooth.js       ← Quelle: Logik (Bluetooth, Anzeige, Speicherung)
├─ build.ps1                 ← baut die Einzeldatei
├─ ls-dashboard-aktuell.html ← gebauter Arbeitsstand (auch im Downloads-Ordner), nicht in Git
├─ docs\                     ← Online-Version (index.html + Manifest + Symbole) für GitHub Pages
├─ web\                      ← Web-App-Manifest + App-Symbole (weißer Camper auf Grün)
├─ versionen\                ← v1.0, v1.1 (schreibgeschützt) + VERSIONEN.md (Änderungsliste, Pläne)
├─ analyse\                  ← Bluetooth-Mitschnitte (Seriennummern!) – nicht in Git, nie veröffentlichen
└─ zwischenstaende\          ← alte Testdateien vom 20.10., nicht in Git
```

- **Bauen:** `.\build.ps1` → `ls-dashboard-aktuell.html` (+ Kopie in Downloads) und `docs\index.html`.
  **Achtung:** Nach dem Bearbeiten kurz warten (1 s), sonst baut das Skript manchmal noch den alten Stand.
- **Version sichern:** `.\build.ps1 -Version v1.x` → `versionen\v1.x\` (schreibgeschützt) + Downloads-Kopie;
  danach in `VERSIONEN.md` eintragen, committen, `git tag -a v1.x`.
- **Hochladen:** `git add -A; git commit …; git push origin main` (nur auf Kommando!). GitHub Pages braucht
  danach 1–2 Minuten.
- Projekt-Git: Autor „177782628“, Remote `https://github.com/177782628/campblick.git`.

**Ordner `C:\Users\lstegmaier\Desktop\CB-TV`** gehört zu einem **anderen Chat** (Variante der App, ohne
GitHub-Verbindung). **Nicht anfassen.**

## 4. Auf dem iPhone

- Browser: **„Bluetooth Browser“** (Angelo Cammalleri, App Store) mit der Online-Adresse, Start per Kurzbefehl.
  Dort laufen alle Geräte, die Zuordnungen bleiben gespeichert.
- Eigenheiten Bluetooth Browser: kein `getDevices()`; nach dem Scrollen 62 px Versatz (gelöst, s. o.).
- Getestet und verworfen:
  - **Nuviu**: ohne Browserleiste (zwei Finger doppelt tippen), findet aber Snettbox und SC330 nicht,
    weil die nur ihren Namen aussenden (gemessen: nur AD-Typen 0x01 + 0x09).
  - **Bluefy**: findet alle Geräte, vergisst aber Zuordnungen nach Neustart; Vollbild nur von Hand.
  - **Safari + Erweiterung beacio**: Bluetooth geht nur im Safari-Tab, nicht als Homebildschirm-App.
  - **WebBLE, Path Browser, The V Browser**: kein Wiederfinden gespeicherter Geräte bzw. veraltet.
  - Homebildschirm-Web-Apps haben auf iOS grundsätzlich **kein** Bluetooth.
- Name „FIETE“, Gerätezuordnungen usw. liegen nur lokal im Browser (localStorage), getrennt je Browser
  und je Adresse.

## 5. Bedienung / Oberfläche

- Kopf: **Camper = Verbinden-Knopf** – grau (Bluetooth aus/kein Gerät), schwarz (bereit), fährt (verbindet),
  grün (alles verbunden). Schriftzug „campblick“, editierbarer Name.
- Karten Gas (Gasflasche, Füllung mit abgerundeten Ecken), Batterie (+ Leistung, negativ = Laden),
  Temperatur (Thermometer, höchster von Tc/T12/T34 + Einzelwerte, „Stand: Uhrzeit“), Solar (Panel + Sonne).
  Unter 20 % (Gas/Batterie) wird die Karte rot.
- Je Karte „Gerät“: Gerät auswählen (Namensfilter), Alle Geräte anzeigen, Verbinden, Trennen,
  Zuordnung löschen. Anzeigen hinzufügen/entfernen.
- Gas: alle 20 s gelesen, 45 s Verbindungszeit. Geräte verbinden parallel. Rückkehr in den Vordergrund
  verbindet bestätigte Geräte automatisch neu.

## 6. Bluetooth-Protokolle (selbst ermittelt)

- **Snettbox** (Microchip RN487x, FW 1.18): Service `49535343-fe7d-4ae5-8fa9-9fafd205e455`,
  Notify `49535343-1e4d-4bd9-ba61-23c647249616`. JSON ca. alle 2 s, getrennt durch `\r`, Wurzel `SB`/`SBC`.
  `B.SoC` Ladestand %, `B.P` Leistung W (negativ = Laden), `P.Tc/T12/T34` Temperaturen °C
  (nur in ausführlichen Meldungen). Weitere: `B.U` mV, `B.I` mA, `B.SoH`, `P.U` 12-V mV, `Cell.Min/Max`.
  Ladestand der Snettbox weicht beim Laden teils von der Hersteller-App ab (Box meldete 100 %, App 93 %) –
  Vergleich ohne Ladegerät steht noch aus.
- **Gasolina**: Service `00001102-0000-1000-8000-00805f9b34fb`, Characteristic
  `00001102-0001-1000-8000-00805f9b34fb` (read), 8 Byte `45 LL LL BB …` → `LLLL/10` = Füllstand %,
  `BB` = Sensorbatterie %. Mit App bei 39 % abgeglichen.
- **SC330**: Service `0000fefb-…` (Stollmann Terminal I/O), sendet nur auf Anfrage; Anfrage unbekannt.
  **Keine Befehle blind an den Regler senden.** Nächster Schritt: Mitschnitt der Büttner-App mit
  Mac + PacketLogger (Bluetooth-Profil von developer.apple.com aufs iPhone, „Additional Tools for Xcode“).
  Android-Weg ging nicht (Firmenhandy ohne Entwickleroptionen).
- PC-Scans: Python-Umgebung `%TEMP%\campblick-ble-scan` mit `bleak` (ggf. neu anlegen).

## 7. Arbeitsregeln (vom Nutzer festgelegt)

1. **Erst lokal bauen und testen. Hochladen nur auf ausdrückliches Kommando** („hochladen“).
2. **GitHub-Anmeldung** per Gerätecode: `gh auth login --hostname github.com --git-protocol https --web`
   (mit `$env:GH_BROWSER='cmd /c rem'`), Nutzer gibt den Code auf github.com/login/device ein, danach
   `gh auth setup-git`. **Angemeldet bleiben, bis der Nutzer „abmelden“ sagt** – dann `gh auth logout`.
   Ist der PC schon abgemeldet und der Nutzer will das so, abgemeldet lassen.
3. Keine Seriennummern/Geräteadressen ins öffentliche Repo (vor jedem Commit prüfen).
4. Neue Stände als Version sichern und in `VERSIONEN.md` eintragen.
5. Deutsch; Texte im UI ohne Umlaute (ae/oe/ue).
6. PATH für gh/git in neuen Shells setzen:
   `$env:Path = [Environment]::GetEnvironmentVariable('Path','User') + ';' + [Environment]::GetEnvironmentVariable('Path','Machine')`

## 8. Offene Punkte / nächste Schritte

1. Klären: aktuellen Stand als **v1.2** sichern?
2. **Solar (SC330)** über Mac-Mitschnitt auswerten.
3. **Offline-Start** ohne Internet (erst wenn die App komplett läuft).
4. Optional: Snettbox-Ladestand ohne Ladegerät mit der App vergleichen.
5. Kleinigkeiten, die schon aufgefallen sind: Untertitel nennt die Temperatur nicht
   („Gas, Batterie und Solar auf einen Blick“); Meldung unter der Überschrift bleibt nach dem Trennen stehen.

# Haushalt-Kompass

Web-App, die öffentliche Haushalte in Deutschland grafisch aufschlüsselt: wohin das Geld fließt, woher es kommt, absolut, in Prozent, pro Kopf und als Anteil an der Wirtschaftsleistung. Jede Zahl trägt ihre amtliche Quelle und den Datenstand. Läuft im Browser und auf iPad/iPhone als Home-Bildschirm-App, ohne eigenen Server.

## Was drin ist

| Haushalt | Tiefe | Jahre |
|---|---|---|
| Bund, Kernhaushalt | jeder Titel, nach Aufgaben, Ministerien und Art | Plan 2016–2026, Entwurf 2027, Ist 2016–2025 |
| Bund, Sondervermögen | jeder Titel der Wirtschaftspläne | Plan 2023–2027, Ist 2025 |
| Nordrhein-Westfalen | jeder Titel | Plan 2022–2026, Ist 2022–2024 |
| Berlin (mit Bezirken) | jeder Titel | Plan 2024–2027 |
| Bayern | Aufgabenbereiche (dreistellige Funktion) | Plan 2026–2027, Ist 2024–2025 (nur Ausgaben) |
| Sachsen-Anhalt | Aufgabenbereiche (dreistellige Funktion) | Plan 2024–2026 |
| Stadt Iserlohn | Produktbereiche/-gruppen und Ertrags-/Aufwandsarten | Plan 2024–2026, Ist 2022–2024 (nach Arten) |

Bayern und Sachsen-Anhalt veröffentlichen ihre Titel nur als PDF. Verwendet wird die amtliche Funktionenübersicht aus dem Haushaltsplan. Berlin stellt ältere Haushalte und Ist-Zahlen nicht als Tabelle für den automatischen Abruf bereit.

## Bedienung

- **Haushalt:** Kacheln (Fläche = Betrag), antippen öffnet die nächste Ebene. Umschalten auf Rangliste oder Tabelle. Rechts Details, Verlauf, Quelle, Erklärung und „KI fragen“.
- **Verlauf:** Entwicklung über die Jahre, Plan gestrichelt, Ist durchgezogen.
- **Vergleich:** Länder nebeneinander nach Aufgabenbereichen, am besten pro Kopf.
- **Bild teilen:** erzeugt ein PNG mit Titel, Quelle und Datenstand (iPad: Teilen-Menü).
- **Quellen:** alle Quellen, Datenstände und Begriffe. Dort auch der Knopf „Daten jetzt aktualisieren“.
- **Einstellungen:** eigener API-Schlüssel für Live-Erklärungen (Claude), Tageslimit, GitHub-Schlüssel für den Aktualisieren-Knopf. Alles bleibt nur im eigenen Browser.

## Aktualisierung

`.github/workflows/daten-aktualisieren.yml` läuft am 3. jedes Monats und auf Knopfdruck. Es lädt alle Quellen neu, prüft sie (`scripts/pruefen.mjs`) und veröffentlicht Änderungen. Neue Bundesjahre (Entwurf, beschlossener Haushalt, Haushaltsrechnung) erkennt das Bund-Skript selbst. Bei den Ländern und Iserlohn stehen die Dateien in einer Liste am Anfang des jeweiligen Skripts; ein neuer Doppelhaushalt oder Haushaltsplan muss dort eingetragen werden.

## Ordner

```
index.html, css/, js/          App (ES-Module, kein Build-Schritt)
  js/data.js                   Laden, Bäume für die drei Gliederungen, Suche
  js/treemap.js, js/charts.js  Diagramme (eigenes SVG, keine Bibliothek)
  js/share.js                  Bildexport
  js/ai.js                     KI-Erklärungen (Claude, eigener Schlüssel, Websuche für Belege)
data/haushalte.json            Verzeichnis aller Haushalte, Datensätze, Einwohner, BIP
data/plaene.json               Namen aus Funktionenplan und Gruppierungsplan (BMF)
data/bund|laender|kommunen/    Datensätze: eine Zeile je Titel [E/A, Kapitel, Titel, Bezeichnung, Funktion, Gruppe, Euro]
data/erklaerungen/             vorab geschriebene Erklärungen (KI, gekennzeichnet)
scripts/                       Importe und Prüfung
  fetch-bund.mjs               bundeshaushalt.de: CSV (Plan) und XML (Haushaltsrechnung)
  fetch_nrw.py                 NRW: Rohdaten-XLS (braucht xlrd); Zwischenzertifikat in scripts/certs
  fetch-be.mjs                 Berlin: Open-Data-CSV
  fetch-funktionen-pdf.mjs     Bayern, Sachsen-Anhalt: Funktionenübersicht aus dem PDF (braucht pdftotext)
  fetch-iserlohn.mjs           Iserlohn: Haushaltsquerschnitt und Gesamtergebnisplan aus dem PDF
  build-plaene.mjs             Namen der Funktionen/Gruppen aus den BMF-PDFs
  build-bezug.py               Einwohner und BIP (VGR der Länder; braucht openpyxl)
  pruefen.mjs                  Prüft alle Datensätze
  serve.mjs                    lokaler Testserver: node scripts/serve.mjs → http://localhost:8765
```

## Regeln, nach denen gebaut wurde

- **Nur amtliche Quellen.** Jede Datei trägt Quelle, Link, Lizenz und Datenstand (Last-Modified der Quelldatei).
- **Summen werden geprüft.** Bund: Ausgaben = Einnahmen und Abgleich mit dem Gesamtbetrag des Haushaltsgesetzes. Bayern, Sachsen-Anhalt, Iserlohn: Summe der Teile = Gesamtsumme im Dokument, sonst bricht der Import ab.
- **Soll und Ist getrennt.** Für abgeschlossene Bundesjahre stammt das Soll aus der Haushaltsrechnung, weil es dort Nachtragshaushalte enthält.
- **Sondervermögen getrennt vom Kernhaushalt**, sonst würden Zuweisungen doppelt gezählt.
- **Kapitel xx9x** im Bundes-CSV sind Anlagen. Nur Wirtschaftspläne von Sondervermögen werden übernommen.
- **Einwohner und BIP** aus einer Quelle (VGR der Länder), damit Bund und Länder zusammenpassen. Für Jahre ohne Wert wird das nächstgelegene Jahr verwendet.
- **Gestaltung:** eine Farbe je Richtung (Ausgaben blau, Einnahmen orange), dünne Marken, Legende ab zwei Reihen, Tabellenansicht zu jedem Diagramm, helles und dunkles Design.
- **KI-Texte** sind immer als solche gekennzeichnet und nennen ihre Quellen.

## Offen

- Bayern 2024/2025 (Plan): Die PDFs ließen sich nicht automatisch laden.
- Berlin vor 2024 und Ist-Zahlen; Sachsen-Anhalt Ist-Zahlen (nur als PDF der Haushaltsrechnung).
- NRW-Entwurf 2027 ist noch nicht als Rohdaten veröffentlicht.
- Weitere Länder: Für die meisten genügt die Funktionenübersicht im Haushaltsplan (siehe `fetch-funktionen-pdf.mjs`).

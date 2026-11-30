// Berlin: Doppelhaushalte als CSV der Senatsverwaltung für Finanzen (Hauptverwaltung und Bezirke, je Titel,
// mit Funktionen- und Gruppierungsnummer). Lizenz laut Datenportal: CC BY (Namensnennung).
//   node scripts/fetch-be.mjs [--offline]
// Neue Doppelhaushalte oder Nachträge: unten in DATEIEN ergänzen (neuere Datei zuerst).
import { laden, csvObjekte, zahl, veroeffentlichen } from "./lib.mjs";

const BASIS = "https://www.berlin.de/sen/finanzen/service/daten/";
const DATEIEN = [
  { datei: "doppelhaushalt_2026_2027.csv", jahre: [2026, 2027], status: "beschlossen", statusText: "Doppelhaushalt 2026/2027, Haushaltsgesetz vom 18.12.2025", titel: "Doppelhaushalt 2026/2027" },
  { datei: "doppelhaushalt_24_25_3_nachtrag.csv", jahre: [2024, 2025], status: "beschlossen", statusText: "Doppelhaushalt 2024/2025 mit 3. Nachtrag", titel: "Doppelhaushalt 2024/2025, 3. Nachtrag" },
];
const QUELLE = "Senatsverwaltung für Finanzen Berlin, Open-Data-Haushaltsdaten";

const datensaetze = [];
const erledigt = new Set();
for (const f of DATEIEN) {
  const r = await laden(BASIS + f.datei, ".cache/be", f.datei);
  if (!r) { console.warn("fehlt:", f.datei); continue; }
  const rows = csvObjekte(r.datei);
  for (const jahr of f.jahre) {
    for (const art of ["Soll", "Ist"]) {
      const key = `${jahr}|${art}`;
      if (erledigt.has(key)) continue;
      const sel = rows.filter((x) => +x.Jahr === jahr && x.BetragTyp === art);
      if (!sel.length) continue;
      erledigt.add(key);
      const dict = { ep: {}, kap: {} };
      const zeilen = [];
      for (const x of sel) {
        const bezirk = x.Bereich !== "30";
        const ep = bezirk ? x.Bereich : x.Einzelplan.padStart(2, "0");
        const kap = bezirk ? x.Bereich + x.Kapitel : x.Kapitel;
        dict.ep[ep] = bezirk ? `Bezirk ${x.Bereichsbezeichnung}` : x.Einzelplanbezeichnung;
        dict.kap[kap] = bezirk ? `${x.Kapitelbezeichnung} (${x.Bereichsbezeichnung})` : x.Kapitelbezeichnung;
        const ea = /^Einnahme/i.test(x.Titelart) ? "E" : "A";
        const v = Math.round(zahl(x.Betrag));
        if (!v) continue;
        zeilen.push([ea, kap, x.Titel, x.Titelbezeichnung.replace(/\s+/g, " "), (x.Funktion || "").padStart(3, "0").replace(/^000$/, ""), (x.Gruppe || "").padStart(3, "0").replace(/^000$/, ""), v]);
      }
      datensaetze.push({
        jahr, art: art.toLowerCase(), status: art === "Ist" ? "abgeschlossen" : f.status, statusText: f.statusText, stand: r.stand,
        lizenz: "CC BY", quellen: [{ titel: `${QUELLE}: ${f.titel}`, url: BASIS + f.datei }], dict, zeilen,
        meta: { ressortName: "Senatsverwaltungen und Bezirke", hinweis: "Berlin ist Land und Gemeinde zugleich. Die Zahlen umfassen Hauptverwaltung und Bezirke." },
      });
    }
  }
}
veroeffentlichen("be", datensaetze, {
  beschreibung: "Landeshaushalt Berlin bis auf jeden Titel, einschließlich der zwölf Bezirke. Doppelhaushalte 2024/2025 und 2026/2027 (Plan). Ältere Haushalte und Ist-Zahlen stellt Berlin nicht als Tabelle für den automatischen Abruf bereit.",
  quellen: [{ titel: "Senatsverwaltung für Finanzen Berlin: Haushaltsdaten (Open Data)", url: BASIS }, { titel: "Berlin: Haushalt und Finanzen", url: "https://www.berlin.de/sen/finanzen/haushalt/" }],
});

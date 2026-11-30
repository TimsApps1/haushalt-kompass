// Stadt Iserlohn: Haushaltspläne (PDF) nach NKF (doppelte Buchführung der Kommunen in NRW).
//   node scripts/fetch-iserlohn.mjs [--offline]       (benötigt pdftotext)
// Verwendet werden zwei amtliche Tabellen jedes Haushaltsplans:
//   - „Haushaltsquerschnitt Ergebnisplan“: ordentliche Erträge und Aufwendungen je Produktbereich und Produktgruppe
//   - „Gesamtergebnisplan“: Erträge und Aufwendungen nach Arten, mit dem Rechnungsergebnis von vor zwei Jahren (Ist)
// Prüfung: Summe aller Produktgruppen = ordentliche Erträge/Aufwendungen laut Gesamtergebnisplan.
// Neue Haushaltspläne: in DOKUMENTE ergänzen (Link von der Seite „Städtische Finanzen“).
import { execFileSync } from "node:child_process";
import { laden, veroeffentlichen } from "./lib.mjs";

const BASIS = "https://www.iserlohn.de/fileadmin/user_upload/Dokumente/Rathaus_Online/Finanzen/Haushalt/";
const DOKUMENTE = [
  { jahr: 2026, datei: "Haushalt_15_06_2026_klein.pdf", status: "beschlossen", statusText: "Haushaltssatzung 2026, Ratsbeschluss 25.03.2026, in Kraft seit 23.04.2026" },
  { jahr: 2025, datei: "Haushalt_2025_klein.pdf", status: "beschlossen", statusText: "Haushaltsplan 2025" },
  { jahr: 2024, datei: "Haushalt_27.05.2024_klein.pdf", status: "beschlossen", statusText: "Haushaltsplan 2024" },
];
const SEITE = "https://www.iserlohn.de/rathaus-politik/rathaus/staedtische-finanzen";
const PB = { "01": "Innere Verwaltung", "02": "Sicherheit und Ordnung", "03": "Schulträgeraufgaben", "04": "Kultur und Wissenschaft", "05": "Soziale Leistungen", "06": "Kinder-, Jugend- und Familienhilfe", "07": "Gesundheitsdienste", "08": "Sportförderung", "09": "Räumliche Planung und Entwicklung, Geoinformationen", "10": "Bauen und Wohnen", "11": "Ver- und Entsorgung", "12": "Verkehrsflächen und -anlagen, ÖPNV", "13": "Natur- und Landschaftspflege", "14": "Umweltschutz", "15": "Wirtschaft und Tourismus", "16": "Allgemeine Finanzwirtschaft", "17": "Stiftungen" };
// Zeilen des Gesamtergebnisplans → Gliederung „Art“ (dreistellige Codes, erste Ziffer 1 = Erträge, 5 = Aufwendungen)
const ARTEN = {
  1: ["E", "101"], 2: ["E", "102"], 3: ["E", "103"], 4: ["E", "104"], 5: ["E", "105"], 6: ["E", "106"], 7: ["E", "107"], 19: ["E", "111"],
  11: ["A", "511"], 12: ["A", "512"], 13: ["A", "513"], 14: ["A", "514"], 15: ["A", "515"], 16: ["A", "516"], 20: ["A", "521"], 27: ["A", "591"],
};
const GRP_NAMEN = { 1: "Erträge", 10: "Ordentliche Erträge", 11: "Finanzerträge", 5: "Aufwendungen", 51: "Ordentliche Aufwendungen", 52: "Zinsen und Finanzaufwendungen", 59: "Globaler Minderaufwand" };

const zahl = (s) => Math.round(parseFloat(s.replace(/\./g, "").replace(",", ".")));
const NUM = String.raw`-?\d{1,3}(?:\.\d{3})*(?:,\d+)?`;

function gesamtergebnisplan(text) {
  const a = text.search(/^Gesamtergebnisplan\s*$/m);
  const teil = text.slice(a, a + 12000);
  const zeilen = {};
  let letzte = null;
  for (const z of teil.split("\n")) {
    const m = new RegExp(String.raw`^(\d{1,2})\s+(.+?)\s+(${NUM})\s+(${NUM})\s+(${NUM})\s+(${NUM})\s+(${NUM})\s+(${NUM})\s*$`).exec(z);
    if (/Gesamtfinanzplan/.test(z)) break;
    if (m) { if (!zeilen[+m[1]]) zeilen[+m[1]] = { name: m[2].trim(), v: m.slice(3, 9).map(zahl) }; letzte = +m[1]; continue; }
    const fort = /^\s{2,}(\S.*?)\s*$/.exec(z);
    if (letzte && fort && !/\d{3}/.test(fort[1])) zeilen[letzte].name = (zeilen[letzte].name.replace(/-$/, "") + (zeilen[letzte].name.endsWith("-") ? "" : " ") + fort[1]).trim();
  }
  return zeilen;
}

function querschnitt(text) {
  const a = text.search(/Haushaltsquerschnitt Ergebnisplan\s*$/m);
  if (a < 0) return null;
  const roh = text.slice(a).split("\n");
  const pos = [];
  for (const z of roh) {
    const m = new RegExp(String.raw`^\s+(\d\d)\s+(.+?)\s+(${NUM})\s+(${NUM})\s+(${NUM})\s+(${NUM})\s+(${NUM})\s+(${NUM})\s+(${NUM})\s*$`).exec(z);
    if (m) { pos.push({ code: m[1], name: m[2].trim(), e: zahl(m[3]), a: zahl(m[4]) }); continue; }
    const fort = /^\s{4,}([a-zäöüß][^\d]*?)\s*$/.exec(z);
    if (pos.length && fort) { const p = pos[pos.length - 1]; p.name = p.name.endsWith("-") ? p.name.slice(0, -1) + fort[1] : p.name + " " + fort[1]; }
    if (/Haushaltsquerschnitt Finanzplan|Finanzplan\s*$/.test(z) && pos.length > 20) break;
  }
  // Produktbereiche erkennen: Ein Bereich verbraucht seine Summe durch die folgenden Produktgruppen
  const gruppen = [];
  let pb = null, restE = 0, restA = 0;
  for (const p of pos) {
    if (!pb || (Math.abs(restE) < 2 && Math.abs(restA) < 2)) {
      if (PB[p.code] === undefined && !pb) continue;
      pb = p; restE = p.e; restA = p.a;
      continue;
    }
    gruppen.push({ pb: pb.code, pbName: pb.name, pg: p.code, name: p.name, e: p.e, a: p.a });
    restE -= p.e; restA -= p.a;
  }
  return gruppen;
}

const datensaetze = [];
const istSchon = new Set();
for (const d of DOKUMENTE) {
  const r = await laden(BASIS + d.datei, ".cache/iserlohn", d.datei);
  if (!r) { console.warn("fehlt:", d.datei); continue; }
  const text = execFileSync("pdftotext", ["-layout", r.datei, "-"], { maxBuffer: 256 * 1024 * 1024 }).toString("utf8");
  const gep = gesamtergebnisplan(text);
  const qs = querschnitt(text);
  const quelle = { titel: `Stadt Iserlohn: Haushaltsplan ${d.jahr} (Gesamtergebnisplan, Haushaltsquerschnitt)`, url: BASIS + d.datei };
  const artZeilen = (spalte) => Object.entries(ARTEN).filter(([nr]) => gep[nr] && gep[nr].v[spalte]).map(([nr, [ea, grp]]) => [ea, "", "", gep[nr].name, "", grp, gep[nr].v[spalte]]);
  const dictGrp = { ...GRP_NAMEN, ...Object.fromEntries(Object.entries(ARTEN).filter(([nr]) => gep[nr]).map(([nr, [, grp]]) => [grp, gep[nr].name])) };
  // Plan des Jahres: Produkte + Arten
  const zeilen = artZeilen(2);
  if (qs?.length) {
    const sE = qs.reduce((s, g) => s + g.e, 0), sA = qs.reduce((s, g) => s + g.a, 0);
    const okE = Math.abs(sE - gep[10].v[2]) < 1000, okA = Math.abs(sA - gep[17].v[2]) < 1000;
    console.log(`Iserlohn ${d.jahr}: Produktgruppen Erträge ${(sE / 1e6).toFixed(2)} Mio. (Plan ${(gep[10].v[2] / 1e6).toFixed(2)}) ${okE ? "✓" : "✗"}, Aufwendungen ${(sA / 1e6).toFixed(2)} Mio. (Plan ${(gep[17].v[2] / 1e6).toFixed(2)}) ${okA ? "✓" : "✗"}`);
    if (!okE || !okA) throw new Error("Summenprüfung Iserlohn fehlgeschlagen");
    const kap = {};
    for (const g of qs) {
      const k = g.pb + g.pg;
      kap[k] = g.name;
      if (g.e) zeilen.push(["E", k, "", g.name, "", "", g.e]);
      if (g.a) zeilen.push(["A", k, "", g.name, "", "", g.a]);
    }
    // Zinsen, Finanzerträge und globaler Minderaufwand sind im Querschnitt nicht je Produktgruppe aufgeteilt
    kap["16FE"] = "Finanzerträge (Zinsen, Beteiligungen)"; kap["16FA"] = "Zinsen und sonstige Finanzaufwendungen"; kap["16GM"] = "Globaler Minderaufwand";
    if (gep[19]?.v[2]) zeilen.push(["E", "16FE", "", kap["16FE"], "", "", gep[19].v[2]]);
    if (gep[20]?.v[2]) zeilen.push(["A", "16FA", "", kap["16FA"], "", "", gep[20].v[2]]);
    if (gep[27]?.v[2]) zeilen.push(["A", "16GM", "", kap["16GM"], "", "", gep[27].v[2]]);
    datensaetze.push({
      ordner: "kommunen", jahr: d.jahr, art: "soll", status: d.status, statusText: d.statusText, stand: r.stand, lizenz: "Amtliches Werk (§ 5 UrhG)",
      quellen: [quelle], dict: { ep: { ...PB }, kap, grp: dictGrp }, zeilen,
      meta: { sichten: ["ressort", "art"], zeilenJeSicht: true, ressortName: "Produktbereiche", hinweis: "Kommunaler Haushalt in doppelter Buchführung: Erträge und Aufwendungen statt Einnahmen und Ausgaben. Investitionen stehen im Finanzplan und sind hier nicht enthalten." },
    });
  }
  // Rechnungsergebnis von vor zwei Jahren (Spalte 0)
  const ij = d.jahr - 2;
  if (!istSchon.has(ij) && gep[10]) {
    istSchon.add(ij);
    datensaetze.push({
      ordner: "kommunen", jahr: ij, art: "ist", status: "abgeschlossen", statusText: `Rechnungsergebnis ${ij} laut Gesamtergebnisplan im Haushaltsplan ${d.jahr}`, stand: r.stand, lizenz: "Amtliches Werk (§ 5 UrhG)",
      quellen: [quelle], dict: { grp: dictGrp }, zeilen: artZeilen(0),
      meta: { sichten: ["art"], zeilenJeSicht: true, hinweis: "Für die tatsächlichen Zahlen gibt es nur die Aufteilung nach Ertrags- und Aufwandsarten." },
    });
  }
}
veroeffentlichen("iserlohn", datensaetze, {
  beschreibung: "Haushalt der Stadt Iserlohn (Ergebnisplan nach NKF): Plan 2024–2026 nach Produktbereichen und Produktgruppen sowie nach Ertrags- und Aufwandsarten, tatsächliche Ergebnisse 2022–2024 nach Arten.",
  quellen: [{ titel: "Stadt Iserlohn: Städtische Finanzen (Haushaltspläne, Haushaltssatzungen, interaktiver Haushalt)", url: SEITE }],
  // Bevölkerung am 31.12. laut IT.NRW, Kommunalprofil Iserlohn (Landesdatenbank, Stand 15.01.2026)
  einwohner: { 2018: 92666, 2019: 92174, 2020: 91815, 2021: 91873, 2022: 92001, 2023: 91884, 2024: 91811 },
  einwohnerQuelle: "IT.NRW, Kommunalprofil Iserlohn, Bevölkerung am 31.12. (Landesdatenbank, Stand 15.01.2026) – https://statistik.nrw/sites/default/files/municipalprofiles/l05962024.pdf",
});

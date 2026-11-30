// Bayern und Sachsen-Anhalt veröffentlichen ihre Haushalte nur als PDF. Verwendet wird die
// „Funktionenübersicht“ (amtliche Tabelle nach Aufgabenbereichen bis zur dreistelligen Funktion),
// die in beiden Haushaltsplänen enthalten ist. Prüfung: Summe der Funktionen = Gesamtsumme im Dokument.
//   node scripts/fetch-funktionen-pdf.mjs [--offline]      (benötigt pdftotext aus poppler-utils)
// Neue Haushalte: in QUELLEN ergänzen (Spaltenbelegung aus dem Tabellenkopf ablesen).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { laden, veroeffentlichen } from "./lib.mjs";

const PL = JSON.parse(readFileSync("data/plaene.json", "utf8"));
const QUELLEN = {
  by: {
    beschreibung: "Staatshaushalt Bayern nach Aufgabenbereichen (Funktionen, dreistellig): Plan 2026 und 2027 (Doppelhaushalt), tatsächliche Ausgaben 2024 und 2025. Bayern veröffentlicht die Titel nur als PDF, deshalb gibt es hier keine Gliederung nach Ministerien und Titeln.",
    quellen: [{ titel: "Bayerisches Staatsministerium der Finanzen und für Heimat: Haushaltspläne", url: "https://www.stmfh.bayern.de/haushalt/haushaltsplaene/" }],
    dokumente: [{
      url: "https://www.stmfh.bayern.de/haushalt/20262027/Haushaltsgesetz.pdf", datei: "by-hg-2026-2027.pdf",
      titel: "Haushaltsgesetz 2026/2027 mit Gesamtplan, Teil III: Funktionenübersicht",
      start: /Teil III: Funktionenübersicht\s*$/m, ende: /Teil IV/, einheit: 1e6,
      spalten: [["E", 2026, "soll"], ["A", 2026, "soll"], ["E", 2027, "soll"], ["A", 2027, "soll"], ["A", 2025, "ist"], ["A", 2024, "ist"]],
      status: { soll: ["beschlossen", "Doppelhaushalt 2026/2027, Haushaltsgesetz vom 08.05.2026"], ist: ["abgeschlossen", "Istergebnis laut Funktionenübersicht des Haushaltsgesetzes 2026/2027 (nur Ausgaben)"] },
    }],
  },
  st: {
    beschreibung: "Landeshaushalt Sachsen-Anhalt nach Aufgabenbereichen (Funktionen, dreistellig): Plan 2024, 2025 und 2026. Sachsen-Anhalt veröffentlicht die Titel nur als PDF, deshalb gibt es hier keine Gliederung nach Ministerien und Titeln. Für 2027 gibt es noch keinen beschlossenen Haushalt.",
    quellen: [{ titel: "Ministerium der Finanzen Sachsen-Anhalt: Haushalt", url: "https://mf.sachsen-anhalt.de/finanzen/haushalt/page" }],
    dokumente: [{
      url: "https://mf.sachsen-anhalt.de/api/media/Haushaltsplan%202025%202026.pdf?collection=document", datei: "st-hhp-2025-2026.pdf", seiten: [40, 70],
      titel: "Haushaltsplan 2025/2026, Funktionenübersicht",
      start: /^\s*Funktionenübersicht\s*$/m, ende: /Haushaltsquerschnitt/, einheit: 1e3,
      spalten: [["E", 2024, "soll"], ["A", 2024, "soll"], ["E", 2025, "soll"], ["A", 2025, "soll"], ["E", 2026, "soll"], ["A", 2026, "soll"]],
      status: { soll: ["beschlossen", "Doppelhaushalt 2025/2026 (Spalte 2024: Ansatz des Vorjahres)"] },
    }],
  },
};

const ZAHL = String.raw`(?:-?\d{1,3}(?:\.\d{3})*(?:,\d+)?|-)`;
const zeileRe = new RegExp(String.raw`^\s*(\d{1,3}|\d\d/\d\d)\s+(.*?)\s{2,}(${ZAHL}(?:\s+${ZAHL})+)\s*$`);
const wert = (s, einheit) => (s === "-" ? 0 : Math.round(parseFloat(s.replace(/\./g, "").replace(",", ".")) * einheit));

for (const [hid, q] of Object.entries(QUELLEN)) {
  const datensaetze = new Map();
  for (const d of q.dokumente) {
    const r = await laden(d.url, ".cache/pdf", d.datei);
    if (!r) { console.warn("fehlt:", d.url); continue; }
    const args = ["-layout", ...(d.seiten ? ["-f", String(d.seiten[0]), "-l", String(d.seiten[1])] : []), r.datei, "-"];
    const text = execFileSync("pdftotext", args, { maxBuffer: 64 * 1024 * 1024 }).toString("utf8");
    const a = text.search(d.start);
    if (a < 0) throw new Error(`${hid}: Funktionenübersicht nicht gefunden`);
    const rest = text.slice(a);
    const e = rest.slice(200).search(d.ende);
    const teil = e > 0 ? rest.slice(0, e + 200) : rest;
    const funktionen = new Map(), haupt = new Map(), ober = new Map();
    let gesamt = null;
    // Umgebrochene Ziffern (Sachsen-Anhalt: „10.745.71“ + „3“ in der Folgezeile) wieder anhängen
    const roh = teil.split("\n");
    for (let i = 0; i + 1 < roh.length; i++) {
      if (!/^\s+\d{1,3}(\s+\d{1,3})*\s*$/.test(roh[i + 1]) || !/\d$/.test(roh[i].trimEnd())) continue;
      const toks = [...roh[i].matchAll(/-?[\d.,]+/g)].map((m) => ({ s: m.index, e: m.index + m[0].length, t: m[0] }));
      const plus = [...roh[i + 1].matchAll(/\d+/g)];
      for (const p of plus) {
        const ziel = toks.filter((t) => Math.abs(t.e - p.index) <= 3).sort((a, b) => Math.abs(a.e - p.index) - Math.abs(b.e - p.index))[0];
        if (ziel) ziel.t += p[0];
      }
      let neu = roh[i];
      for (const t of toks.slice().reverse()) neu = neu.slice(0, t.s) + t.t + neu.slice(t.e);
      roh[i] = neu;
      roh[i + 1] = "";
    }
    for (const z of roh) {
      const g = /Gesamtsumme\s+((?:\S+\s+){1,}\S+)\s*$/.exec(z);
      if (g && !gesamt) gesamt = g[1].trim().split(/\s+/).map((x) => wert(x, d.einheit));
      const m = zeileRe.exec(z);
      if (!m) continue;
      const werte = m[3].trim().split(/\s+/);
      if (werte.length !== d.spalten.length) continue;
      const v = werte.map((x) => wert(x, d.einheit));
      if (/^\d{3}$/.test(m[1])) { if (!funktionen.has(m[1])) funktionen.set(m[1], { name: m[2].trim(), v }); }
      else if (/^\d$/.test(m[1])) { if (!haupt.has(m[1])) haupt.set(m[1], v); }
      else if (!ober.has(m[1])) ober.set(m[1], { name: m[2].trim(), v });
    }
    // Oberfunktionen ohne (vollständige) dreistellige Unterteilung: Rest als eigene Zeile „…0“
    const rundung = d.einheit === 1e6 ? 1e5 : d.einheit;
    for (const [code, o] of ober) {
      const pre = code.split("/");
      const kinder = [...funktionen].filter(([f]) => pre.some((p) => f.startsWith(p)));
      const restWerte = o.v.map((x, i) => x - kinder.reduce((s, [, f]) => s + f.v[i], 0));
      const tol = (kinder.length + 1) * rundung;
      if (restWerte.some((x) => Math.abs(x) > tol)) {
        const fkz = pre[0] + "0";
        funktionen.set(fkz, { name: PL.funktionen[pre[0]] || o.name, v: restWerte.map((x) => (Math.abs(x) > tol ? x : 0)), rest: kinder.length > 0 });
      }
    }
    // Prüfung gegen die Hauptfunktionen und die Gesamtsumme des Dokuments
    const summen = d.spalten.map((_, i) => [...funktionen.values()].reduce((s, f) => s + f.v[i], 0));
    const hSummen = d.spalten.map((_, i) => [...haupt.values()].reduce((s, v) => s + v[i], 0));
    d.spalten.forEach(([ea, jahr, art], i) => {
      const soll = gesamt ? gesamt[i] : hSummen[i];
      const abw = Math.abs(summen[i] - soll);
      const ok = abw <= Math.max(funktionen.size * d.einheit, soll * 0.0005);
      console.log(`${hid} ${jahr} ${art} ${ea}: Summe Funktionen ${(summen[i] / 1e9).toFixed(3)} Mrd. €, Dokument ${(soll / 1e9).toFixed(3)} Mrd. € ${ok ? "✓" : "✗ ABWEICHUNG"}`);
      if (!ok) throw new Error("Summenprüfung fehlgeschlagen");
      const key = `${jahr}|${art}`;
      if (!datensaetze.has(key)) {
        const [status, statusText] = d.status[art];
        datensaetze.set(key, {
          jahr, art, status, statusText, stand: r.stand, lizenz: "Amtliches Werk (§ 5 UrhG)", dict: { fkz: {} }, zeilen: [],
          quellen: [{ titel: d.titel, url: d.url }],
          meta: { sichten: ["aufgabe"], ebene: "funktion", hinweis: art === "ist" ? "Für die tatsächlichen Zahlen enthält die Quelle nur Ausgaben." : undefined },
        });
      }
      const ds = datensaetze.get(key);
      for (const [fkz, f] of funktionen) {
        if (!f.v[i]) continue;
        const name = f.rest ? `${f.name}: übrige` : (PL.funktionen[fkz] || f.name);
        if (!PL.funktionen[fkz] || f.rest) ds.dict.fkz[fkz] = name;
        ds.zeilen.push([ea, "", "", name, fkz, "", f.v[i]]);
      }
    });
  }
  veroeffentlichen(hid, [...datensaetze.values()], { beschreibung: q.beschreibung, quellen: q.quellen });
}

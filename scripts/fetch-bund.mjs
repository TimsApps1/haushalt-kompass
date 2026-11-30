// Lädt den Bundeshaushalt von www.bundeshaushalt.de (BMF) und erzeugt die Datensätze der App.
//
//   node scripts/fetch-bund.mjs            lädt neu (nur geänderte Dateien) und baut alles
//   node scripts/fetch-bund.mjs --offline  baut nur aus dem Zwischenspeicher .cache/bund
//
// Quellen (amtlich, Datenlizenz Deutschland – Namensnennung – 2.0):
//   Soll (Haushaltsplan, beschlossen):  /static/daten/{J}/soll/HH_{J}_ALL.csv  (ab 2024; T€; inkl. Wirtschaftspläne der Sondervermögen)
//   Soll (Regierungsentwurf):           /static/daten/{J}/soll/draft/HH_{J}_RegE_ALL.csv
//   Ist + Soll inkl. Nachträgen:        /static/daten/{J}/ist/rechnung_{J}.xml (Haushaltsrechnung; €)
// Regeln:
//   - Für abgeschlossene Jahre kommt das Soll aus der Haushaltsrechnung, weil es dort Nachtragshaushalte enthält.
//   - Einnahme oder Ausgabe ergibt sich aus der ersten Ziffer der Titelnummer (0–3 Einnahme, 4–9 Ausgabe).
//   - Kapitel xx9x sind Anlagen. Wirtschaftspläne von Sondervermögen kommen in den Bereich „Sondervermögen“,
//     andere Anlagen (EU-Eigenmittel, Marktordnung, NATO …) werden weggelassen, weil sie nicht zum Kernhaushalt zählen.
//   - Kontrollsummen: Ausgaben = Einnahmen im Kernhaushalt (der Haushalt ist immer ausgeglichen, inkl. Krediten).
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";

const BASIS = "https://www.bundeshaushalt.de/static/daten";
const CACHE = ".cache/bund";
const OFFLINE = process.argv.includes("--offline");
const ERSTES_JAHR = 2016;
const heute = new Date();
const LETZTES_JAHR = heute.getFullYear() + 1;

// Status, der sich nicht aus den Dateien ablesen lässt (Gesetzesdaten). Neue Jahre ohne Eintrag: „beschlossen“ bzw. „Entwurf“.
const STATUS = {
  2026: { soll: "Haushaltsgesetz 2026 vom 22.12.2025 (BGBl. 2025 I Nr. 343)" },
  2027: { entwurf: "Regierungsentwurf vom 06.07.2026. Der Bundestag hat am 27.11.2026 Ausgaben von 555,94 Mrd. € beschlossen, diese Fassung ist noch nicht als Datei veröffentlicht." },
};

mkdirSync(CACHE, { recursive: true });

async function laden(pfad, datei) {
  const ziel = join(CACHE, datei);
  if (OFFLINE) return existsSync(ziel) ? { datei: ziel, stand: dateiStand(ziel) } : null;
  const url = `${BASIS}/${pfad}`;
  const r = await fetch(url, { headers: { "user-agent": "haushalt-kompass (Datenabruf)" } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 1000) return null; // Fehlerseite
  writeFileSync(ziel, buf);
  const lm = r.headers.get("last-modified");
  const stand = lm ? new Date(lm).toISOString().slice(0, 10) : heute.toISOString().slice(0, 10);
  writeFileSync(ziel + ".stand", stand);
  return { datei: ziel, stand, url };
}
function dateiStand(ziel) {
  return existsSync(ziel + ".stand") ? readFileSync(ziel + ".stand", "utf8").trim() : statSync(ziel).mtime.toISOString().slice(0, 10);
}

// ---------- CSV (Haushaltsplan) ----------
function csvZeilen(text) {
  const zeilen = [];
  let feld = "", zeile = [], inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      // Ein Anführungszeichen beendet das Feld nur vor ; oder Zeilenende. Die BMF-Dateien enthalten
      // gelegentlich unmaskierte Anführungszeichen im Text (z. B. Sondervermögen "Ausbau …").
      if (c === '"') {
        if (text[i + 1] === '"' && /[;\r\n]/.test(text[i + 2] || "\n") && !/["]$/.test(feld) && feld.includes('"')) { feld += '"'; inQ = false; i++; }
        else if (text[i + 1] === '"') { feld += '"'; i++; }
        else if (i + 1 >= text.length || /[;\r\n]/.test(text[i + 1])) inQ = false;
        else feld += c;
      }
      else feld += c;
    } else if (c === '"') inQ = true;
    else if (c === ";") { zeile.push(feld); feld = ""; }
    else if (c === "\n") { zeile.push(feld.replace(/\r$/, "")); zeilen.push(zeile); zeile = []; feld = ""; }
    else feld += c;
  }
  if (feld || zeile.length) { zeile.push(feld); zeilen.push(zeile); }
  return zeilen;
}
function zahl(s) {
  s = String(s ?? "").trim();
  if (!s) return 0;
  const neg = s.endsWith("-") || s.startsWith("-");
  s = s.replace(/^-|-$/g, "").replace(/\./g, "").replace(",", ".");
  const v = parseFloat(s) || 0;
  return neg ? -v : v;
}

function leseCsv(datei) {
  const text = readFileSync(datei, "utf8").replace(/^﻿/, "");
  const [kopf, ...rest] = csvZeilen(text);
  const k = kopf.map((h) => h.trim().toLowerCase());
  const idx = (re) => k.findIndex((h) => re.test(h));
  const I = { ep: idx(/^einzelplan$/), epT: idx(/^einzelplan-text$/), ea: idx(/^ein(n)?ahmen-ausgaben$/), kap: idx(/^kapitel$/), kapT: idx(/^kapitel-text$/), titel: idx(/^titel$/), fkt: idx(/^funktion$/), text: idx(/^titel-text$/), soll: idx(/^soll/) };
  for (const [n, v] of Object.entries(I)) if (v < 0) throw new Error(`${datei}: Spalte ${n} fehlt (Kopf: ${k.join(";")})`);
  const zeilen = [], ep = {}, kap = {};
  for (const r of rest) {
    if (r.length < k.length - 2 || !r[I.titel]) continue;
    const kp = r[I.kap].length === 4 ? r[I.kap] : r[I.ep].padStart(2, "0") + r[I.kap].padStart(2, "0");
    ep[kp.slice(0, 2)] = r[I.epT].trim();
    kap[kp] = r[I.kapT].trim();
    const titel = r[I.titel].trim();
    zeilen.push({ kap: kp, titel, fkt: r[I.fkt] ? r[I.fkt].trim().padStart(3, "0") : "", text: r[I.text].trim().replace(/\s+/g, " "), soll: Math.round(zahl(r[I.soll]) * 1000) });
  }
  return { zeilen, ep, kap };
}

// ---------- XML (Haushaltsrechnung) ----------
function leseXml(datei) {
  const x = readFileSync(datei, "utf8");
  const zeilen = [];
  const kapRe = /<kapitel\s+nr="(\d+)"[^>]*>([\s\S]*?)<\/kapitel>/g;
  let km;
  while ((km = kapRe.exec(x))) {
    const kap = km[1];
    const titelRe = /<titel\s([^>]*)>([\s\S]*?)<\/titel>/g;
    let tm, n = 0;
    while ((tm = titelRe.exec(km[2]))) {
      const attr = Object.fromEntries([...tm[1].matchAll(/([\w-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]));
      const texte = [...tm[2].matchAll(/<text>([\s\S]*?)<\/text>/g)].map((t) => dekodiere(t[1]).trim());
      const soll = /<soll\s+wert="([^"]*)"/.exec(tm[2]);
      const ist = /<ist\s+wert="([^"]*)"/.exec(tm[2]);
      let titel = attr.nr || "";
      const ea = titel ? (/^[0-3]/.test(titel) ? "E" : "A") : attr["ein-aus-art"] === "einnahmen" ? "E" : "A";
      if (!titel) titel = `x${String(++n).padStart(4, "0")}`;
      zeilen.push({ kap, titel, ea, fkt: attr.fkt ? attr.fkt.padStart(3, "0") : "", text: texte.join(" ").replace(/\s+/g, " "), soll: Math.round(soll ? zahl(soll[1]) : 0), ist: Math.round(ist ? zahl(ist[1]) : 0) });
    }
  }
  return zeilen;
}
function dekodiere(s) {
  return s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d));
}

// ---------- Aufteilen in Kernhaushalt und Sondervermögen ----------
const istAnlage = (kap) => /^\d\d9\d$/.test(kap);
function istSondervermoegen(kapText) {
  return /wirtschaftsplan/i.test(kapText || "");
}
function svName(kapText) {
  return (kapText || "").replace(/^Anlage\s+\d+\s+/i, "").replace(/^Wirtschaftsplan\s+(des|der)\s+/i, "")
    .replace(/^Sondervermögens\b/, "Sondervermögen").replace(/\bFonds\b(?= nach)/, "Fonds").replace(/["„“]/g, "").replace(/\s+/g, " ").trim()
    .replace(/^\w/, (c) => c.toUpperCase());
}

function eaVon(z) { return z.ea || (/^[0-3]/.test(z.titel) ? "E" : "A"); }
function grpVon(titel) { return /^\d{3}/.test(titel) ? titel.slice(0, 3) : ""; }

function zeilenFuer(liste, feld, filter) {
  return liste.filter(filter).map((z) => [eaVon(z), z.kap, z.titel, z.text, z.fkt, grpVon(z.titel), z[feld]]).filter((z) => z[6] !== 0);
}

function summe(zeilen, ea) { return zeilen.filter((z) => z[0] === ea).reduce((s, z) => s + z[6], 0); }

// ---------- Hauptprogramm ----------
const QUELLE_TITEL = "Bundesministerium der Finanzen, bundeshaushalt.de";
const LIZENZ = "dl-de/by-2-0";
const datensaetze = [];
const namenNachJahr = {};
const ausgabe = {};

async function main() {
  // 1) Pläne (CSV): beschlossen, sonst Entwurf
  const plaene = {};
  for (let j = ERSTES_JAHR; j <= LETZTES_JAHR; j++) {
    const kandidaten = j >= 2024 || j > heute.getFullYear()
      ? [[`${j}/soll/HH_${j}_ALL.csv`, "beschlossen"], [`${j}/soll/draft/HH_${j}_RegE_ALL.csv`, "entwurf"], [`${j}/soll/draft/HH_${j}_ALL.csv`, "entwurf"]]
      : [[{ 2016: "2016/soll/Haushalt_2016_utf8.csv", 2023: "2023/soll/HH_2023.csv" }[j] || `${j}/soll/hh_${j}_utf8.csv`, "beschlossen"]];
    for (const [pfad, status] of kandidaten) {
      const r = await laden(pfad, `soll_${j}_${status}.csv`);
      if (r) { plaene[j] = { ...leseCsv(r.datei), status, stand: r.stand, url: `${BASIS}/${pfad}` }; break; }
    }
  }
  // 2) Rechnungen (XML)
  const rechnungen = {};
  for (let j = ERSTES_JAHR; j <= heute.getFullYear(); j++) {
    const pfad = `${j}/ist/rechnung_${j}.xml`;
    const r = await laden(pfad, `ist_${j}.xml`);
    if (r) rechnungen[j] = { zeilen: leseXml(r.datei), stand: r.stand, url: `${BASIS}/${pfad}` };
  }
  // Namen für Einzelpläne und Kapitel: aus dem Plan desselben Jahres, sonst dem nächstgelegenen
  const planJahre = Object.keys(plaene).map(Number);
  const namen = (j) => {
    const nah = planJahre.slice().sort((a, b) => Math.abs(a - j) - Math.abs(b - j))[0];
    return { ep: { ...plaene[nah]?.ep, ...plaene[j]?.ep }, kap: { ...plaene[nah]?.kap, ...plaene[j]?.kap } };
  };

  const alleJahre = [...new Set([...planJahre, ...Object.keys(rechnungen).map(Number)])].sort();
  for (const j of alleJahre) {
    const n = namen(j);
    const svKap = Object.keys(n.kap).filter((k) => istAnlage(k) && istSondervermoegen(n.kap[k]));
    const kern = (z) => !istAnlage(z.kap);
    const sv = (z) => svKap.includes(z.kap);
    const dictKern = { ep: n.ep, kap: Object.fromEntries(Object.entries(n.kap).filter(([k]) => !istAnlage(k))) };
    const dictSv = { kap: Object.fromEntries(svKap.map((k) => [k, svName(n.kap[k])])) };
    const re = rechnungen[j];
    const pl = plaene[j];
    // Soll: aus der Rechnung (inkl. Nachträgen), sonst aus dem Plan
    if (re) {
      schreibe("kern", j, "soll", zeilenFuer(re.zeilen, "soll", kern), dictKern, { status: "beschlossen", statusText: "Soll einschließlich Nachtragshaushalten, laut Haushaltsrechnung", stand: re.stand, url: re.url, titel: `Haushaltsrechnung des Bundes ${j}` });
      schreibe("kern", j, "ist", zeilenFuer(re.zeilen, "ist", kern), dictKern, { status: "abgeschlossen", statusText: "Haushaltsrechnung", stand: re.stand, url: re.url, titel: `Haushaltsrechnung des Bundes ${j}` });
      const svIst = zeilenFuer(re.zeilen, "ist", sv);
      if (svIst.length) {
        schreibe("sv", j, "soll", zeilenFuer(re.zeilen, "soll", sv), dictSv, { status: "beschlossen", statusText: "Wirtschaftspläne laut Haushaltsrechnung", stand: re.stand, url: re.url, titel: `Haushaltsrechnung des Bundes ${j}` });
        schreibe("sv", j, "ist", svIst, dictSv, { status: "abgeschlossen", statusText: "Haushaltsrechnung", stand: re.stand, url: re.url, titel: `Haushaltsrechnung des Bundes ${j}` });
      } else if (pl) {
        const svSoll = zeilenFuer(pl.zeilen, "soll", sv);
        if (svSoll.length) schreibe("sv", j, "soll", svSoll, dictSv, { status: pl.status, stand: pl.stand, url: pl.url, titel: `Haushaltsplan des Bundes ${j}, Anlagen` });
      }
    } else if (pl) {
      const st = STATUS[j] || {};
      const statusText = pl.status === "entwurf" ? st.entwurf || "Regierungsentwurf" : st.soll || "Haushaltsgesetz";
      schreibe("kern", j, "soll", zeilenFuer(pl.zeilen, "soll", kern), dictKern, { status: pl.status, statusText, stand: pl.stand, url: pl.url, titel: `${pl.status === "entwurf" ? "Entwurf des Haushaltsplans" : "Haushaltsplan"} des Bundes ${j}` });
      const svSoll = zeilenFuer(pl.zeilen, "soll", sv);
      if (svSoll.length) schreibe("sv", j, "soll", svSoll, dictSv, { status: pl.status, statusText: "Wirtschaftspläne (Anlagen zum Haushaltsplan)", stand: pl.stand, url: pl.url, titel: `${pl.status === "entwurf" ? "Entwurf des Haushaltsplans" : "Haushaltsplan"} des Bundes ${j}, Anlagen` });
    }
  }

  // haushalte.json aktualisieren
  const idxPfad = "data/haushalte.json";
  const idx = JSON.parse(readFileSync(idxPfad, "utf8"));
  const bund = idx.haushalte.find((h) => h.id === "bund");
  bund.datensaetze = datensaetze.sort((a, b) => a.jahr - b.jahr || a.art.localeCompare(b.art) || a.teil.localeCompare(b.teil));
  bund.zeitreihen = "bund/zeitreihen.json";
  idx.stand = heute.toISOString().slice(0, 10);
  writeFileSync(idxPfad, JSON.stringify(idx, null, 1) + "\n");
  writeFileSync("data/bund/zeitreihen.json", JSON.stringify(zeitreihen()));
  console.log(`Fertig: ${datensaetze.length} Datensätze.`);
}

function schreibe(teil, jahr, art, zeilen, dict, info) {
  const datei = `bund/${teil}-${jahr}-${art}.json`;
  const A = summe(zeilen, "A"), E = summe(zeilen, "E");
  if (teil === "kern" && Math.abs(A - E) > Math.max(1e6, A * 0.0005)) console.warn(`Achtung ${datei}: Ausgaben ${A} ≠ Einnahmen ${E}`);
  const meta = {
    haushalt: "bund", teil, jahr, art, status: info.status, statusText: info.statusText, stand: info.stand, lizenz: LIZENZ,
    quellen: [{ titel: `${info.titel} (${QUELLE_TITEL})`, url: info.url }],
    summen: { A, E },
  };
  if (teil === "sv") {
    meta.ohneEinzelplan = true;
    meta.ressortName = "Sondervermögen";
    meta.hinweis = "Sondervermögen werden getrennt vom Kernhaushalt gezeigt. Zuweisungen aus dem Kernhaushalt erscheinen hier als Einnahme und dort als Ausgabe.";
  }
  writeFileSync(join("data", datei), JSON.stringify({ meta, dict, zeilen }));
  datensaetze.push({ teil, jahr, art, status: info.status, stand: info.stand, datei });
  ausgabe[datei] = { meta, zeilen };
  console.log(`${datei}: ${zeilen.length} Titel, Ausgaben ${(A / 1e9).toFixed(2)} Mrd. €, Einnahmen ${(E / 1e9).toFixed(2)} Mrd. €`);
}

/** Summen je Gliederungsknoten und Jahr für schnelle Zeitverläufe (ohne Einzeltitel). */
function zeitreihen() {
  const out = {};
  for (const [datei, { meta, zeilen }] of Object.entries(ausgabe)) {
    const key = `${meta.teil}|${meta.art}|${meta.jahr}`;
    const s = {};
    const add = (id, v) => { s[id] = (s[id] || 0) + v; };
    for (const z of zeilen) {
      const [ea, kap, , , fkz, grp, v] = z;
      add(`${ea}|root`, v);
      add(`${ea}|ep:${kap.slice(0, 2)}`, v);
      add(`${ea}|kap:${kap}`, v);
      const f = fkz || "?", g = grp || "?";
      add(`${ea}|f1:${f[0]}`, v); add(`${ea}|f2:${fkz ? fkz.slice(0, 2) : "?"}`, v); add(`${ea}|f3:${f}`, v);
      add(`${ea}|g1:${g[0]}`, v); add(`${ea}|g2:${grp ? grp.slice(0, 2) : "?"}`, v); add(`${ea}|g3:${g}`, v);
    }
    out[key] = s;
  }
  return out;
}

main().catch((e) => { console.error(e); process.exit(1); });

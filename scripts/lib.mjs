// Gemeinsame Bausteine für die Import-Skripte der Länder und Kommunen.
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";

export const OFFLINE = process.argv.includes("--offline");
export const heute = new Date();

/** Lädt eine Datei in den Zwischenspeicher. Gibt { datei, stand } zurück oder null (nicht vorhanden). */
export async function laden(url, ordner, datei) {
  mkdirSync(ordner, { recursive: true });
  const ziel = join(ordner, datei);
  const stand = () => (existsSync(ziel + ".stand") ? readFileSync(ziel + ".stand", "utf8").trim() : statSync(ziel).mtime.toISOString().slice(0, 10));
  if (OFFLINE) return existsSync(ziel) ? { datei: ziel, stand: stand(), url } : null;
  const r = await fetch(url, { headers: { "user-agent": "haushalt-kompass (Datenabruf)" } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 1000) return null;
  writeFileSync(ziel, buf);
  const lm = r.headers.get("last-modified");
  writeFileSync(ziel + ".stand", lm ? new Date(lm).toISOString().slice(0, 10) : heute.toISOString().slice(0, 10));
  return { datei: ziel, stand: stand(), url };
}

/** CSV mit ; als Trenner. Robust gegen unmaskierte Anführungszeichen im Text. */
export function csvZeilen(text) {
  text = text.replace(/^﻿/, "");
  const zeilen = [];
  let feld = "", zeile = [], inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"' && /[;\r\n]/.test(text[i + 2] || "\n") && feld.includes('"')) { feld += '"'; inQ = false; i++; }
        else if (text[i + 1] === '"') { feld += '"'; i++; }
        else if (i + 1 >= text.length || /[;\r\n]/.test(text[i + 1])) inQ = false;
        else feld += c;
      } else feld += c;
    } else if (c === '"' && feld === "") inQ = true;
    else if (c === ";") { zeile.push(feld); feld = ""; }
    else if (c === "\n") { zeile.push(feld.replace(/\r$/, "")); zeilen.push(zeile); zeile = []; feld = ""; }
    else feld += c;
  }
  if (feld || zeile.length) { zeile.push(feld.replace(/\r$/, "")); zeilen.push(zeile); }
  return zeilen;
}

export function csvObjekte(datei) {
  const [kopf, ...rest] = csvZeilen(readFileSync(datei, "utf8"));
  const k = kopf.map((x) => x.trim());
  return rest.filter((r) => r.length >= k.length - 1).map((r) => Object.fromEntries(k.map((n, i) => [n, (r[i] ?? "").trim()])));
}

/** Deutsche Zahl: 1.234,56 oder 1234.56; Minus vorn oder hinten. */
export function zahl(s) {
  s = String(s ?? "").trim();
  if (!s) return 0;
  const neg = s.endsWith("-") || s.startsWith("-");
  s = s.replace(/^-|-$/g, "");
  if (/,\d{1,2}$/.test(s) || /\.\d{3}(\.|,|$)/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  const v = parseFloat(s) || 0;
  return neg ? -v : v;
}

export const summe = (zeilen, ea) => zeilen.filter((z) => z[0] === ea).reduce((s, z) => s + z[6], 0);

/** Summen je Gliederungsknoten (für schnelle Zeitverläufe). Schlüssel wie in der App: "A|f1:2". */
export function knotenSummen(zeilen, { ohneEinzelplan = false, zeilenJeSicht = false } = {}) {
  const s = {};
  const add = (id, v) => { s[id] = (s[id] || 0) + v; };
  // Bei „zeilenJeSicht“ gehört jede Zeile nur zu einer Gliederung; die Gesamtsumme kommt dann aus einer davon.
  const rootAus = zeilenJeSicht ? (zeilen.some((z) => z[5]) ? 5 : zeilen.some((z) => z[1]) ? 1 : 4) : -1;
  for (const [ea, kap, , , fkz, grp, v] of zeilen) {
    if (rootAus < 0 || [ea, kap, , , fkz, grp][rootAus]) add(`${ea}|root`, v);
    if (!zeilenJeSicht || kap) {
      if (!ohneEinzelplan) add(`${ea}|ep:${kap.slice(0, 2)}`, v);
      add(`${ea}|kap:${kap}`, v);
    }
    const f = fkz || "?", g = grp || "?";
    if (!zeilenJeSicht || fkz) { add(`${ea}|f1:${f[0]}`, v); add(`${ea}|f2:${fkz ? fkz.slice(0, 2) : "?"}`, v); add(`${ea}|f3:${f}`, v); }
    if (!zeilenJeSicht || grp) { add(`${ea}|g1:${g[0]}`, v); add(`${ea}|g2:${grp ? grp.slice(0, 2) : "?"}`, v); add(`${ea}|g3:${g}`, v); }
  }
  return s;
}

/** Schreibt Datensätze eines Haushalts und trägt sie in data/haushalte.json ein. */
export function veroeffentlichen(hid, datensaetze, extra = {}) {
  const zr = {};
  const eintraege = [];
  for (const d of datensaetze) {
    const datei = `${d.ordner || "laender"}/${hid}-${d.teil || "kern"}-${d.jahr}-${d.art}.json`;
    const basis = d.meta?.zeilenJeSicht ? d.zeilen.filter((z) => (d.zeilen.some((y) => y[5]) ? z[5] : z[1])) : d.zeilen;
    const A = summe(basis, "A"), E = summe(basis, "E");
    const meta = { haushalt: hid, teil: d.teil || "kern", jahr: d.jahr, art: d.art, status: d.status, statusText: d.statusText, stand: d.stand, lizenz: d.lizenz, quellen: d.quellen, summen: { A, E }, ...(d.meta || {}) };
    writeFileSync(join("data", datei), JSON.stringify({ meta, dict: d.dict, zeilen: d.zeilen }));
    eintraege.push({ teil: d.teil || "kern", jahr: d.jahr, art: d.art, status: d.status, stand: d.stand, datei });
    zr[`${d.teil || "kern"}|${d.art}|${d.jahr}`] = knotenSummen(d.zeilen, d.meta || {});
    console.log(`${datei}: ${d.zeilen.length} Posten, Ausgaben ${(A / 1e9).toFixed(3)} Mrd. €, Einnahmen ${(E / 1e9).toFixed(3)} Mrd. €`);
  }
  const zrDatei = `${datensaetze[0]?.ordner || "laender"}/${hid}-zeitreihen.json`;
  writeFileSync(join("data", zrDatei), JSON.stringify(zr));
  const idx = JSON.parse(readFileSync("data/haushalte.json", "utf8"));
  const h = idx.haushalte.find((x) => x.id === hid);
  Object.assign(h, extra, { datensaetze: eintraege.sort((a, b) => a.jahr - b.jahr || a.art.localeCompare(b.art)), zeitreihen: zrDatei });
  idx.stand = heute.toISOString().slice(0, 10);
  writeFileSync("data/haushalte.json", JSON.stringify(idx, null, 1) + "\n");
}

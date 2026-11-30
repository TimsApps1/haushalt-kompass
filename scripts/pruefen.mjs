// Prüft alle Datensätze: Datei vorhanden, Zeilen gültig, Quellen angegeben, Summen plausibel.
//   node scripts/pruefen.mjs
import { readFileSync, existsSync } from "node:fs";

const idx = JSON.parse(readFileSync("data/haushalte.json", "utf8"));
let fehler = 0;
const melde = (t) => { console.error("FEHLER: " + t); fehler++; };
for (const h of idx.haushalte) {
  for (const d of h.datensaetze || []) {
    const pfad = "data/" + d.datei;
    if (!existsSync(pfad)) { melde(`${h.id}: ${pfad} fehlt`); continue; }
    const ds = JSON.parse(readFileSync(pfad, "utf8"));
    if (!ds.meta?.quellen?.length || !ds.meta.quellen[0].url) melde(`${pfad}: keine Quelle`);
    if (!ds.meta?.stand) melde(`${pfad}: kein Datenstand`);
    if (!Array.isArray(ds.zeilen) || !ds.zeilen.length) melde(`${pfad}: keine Zeilen`);
    for (const z of ds.zeilen.slice(0, 50000)) {
      if (z.length !== 7 || !["A", "E"].includes(z[0]) || typeof z[6] !== "number" || !isFinite(z[6])) { melde(`${pfad}: ungültige Zeile ${JSON.stringify(z)}`); break; }
    }
    const { A, E } = ds.meta.summen || {};
    if (!(A > 0)) melde(`${pfad}: Ausgabensumme fehlt oder ist null`);
    if (h.art !== "kommune" && d.art === "soll" && E > 0 && Math.abs(A - E) > A * 0.001) melde(`${pfad}: Plan nicht ausgeglichen (A ${A}, E ${E})`);
  }
}
console.log(fehler ? `${fehler} Fehler` : `Alles in Ordnung: ${idx.haushalte.reduce((s, h) => s + (h.datensaetze?.length || 0), 0)} Datensätze geprüft.`);
process.exit(fehler ? 1 : 0);

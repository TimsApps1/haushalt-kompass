// Baut data/plaene.json (Namen der Funktionen und Gruppen) aus den amtlichen PDFs des BMF.
// Aufruf:
//   pdftotext -layout funktionenplan.pdf .cache/f.txt
//   pdftotext -layout gruppierungsplan.pdf .cache/g.txt
//   node scripts/build-plaene.mjs
// Quellen: BMF, Funktionenplan (Stand 12.11.2024) und Gruppierungsplan (Stand 10.11.2026),
// https://www.bundesfinanzministerium.de → Haushaltsrecht und Haushaltssystematik
import { readFileSync, writeFileSync } from "node:fs";

function parse(text, labelRe) {
  const out = {};
  const zeilen = text.split("\n");
  for (let i = 0; i < zeilen.length; i++) {
    const m = /^(\d{1,3})\s{2,}(\S.*?)\s*$/.exec(zeilen[i]);
    if (!m) continue;
    const code = m[1];
    let rest = m[2];
    const lab = new RegExp(`\\s{2,}${labelRe}\\s+${code}$`).exec(rest);
    if (lab) rest = rest.slice(0, lab.index);
    else if (/\s{2,}/.test(rest)) continue; // Tabellenzeile o. Ä.
    // Fortsetzungszeilen: genau 11 Leerzeichen Einrückung (Spalte des Namens)
    let name = rest.trim();
    for (let j = i + 1; j < zeilen.length; j++) {
      const z = zeilen[j];
      if (!/^ {11}\S/.test(z)) break;
      const t = z.trim();
      name += /[a-zäöüß]-$/.test(name) && /^[a-zäöü]/.test(t) ? t : " " + t;
      name = name.replace(/([a-zäöüß])- ?(?=[a-zäöü])$/, "$1");
    }
    name = name.replace(/\s+/g, " ");
    if (!out[code]) out[code] = name;
  }
  return out;
}

const f = parse(readFileSync(".cache/f.txt", "utf8"), "(?:Hauptfunktion|Oberfunktion|Funk ?tion)");
const g = parse(readFileSync(".cache/g.txt", "utf8"), "(?:Hauptgruppe|Obergruppe|Gruppe)");
// Plausibilität: alle Hauptfunktionen 0–8 und Hauptgruppen 0–9 vorhanden
for (const c of "012345678") if (!f[c]) throw new Error("Hauptfunktion fehlt: " + c);
for (const c of "0123456789") if (!g[c]) throw new Error("Hauptgruppe fehlt: " + c);
const plaene = {
  quelle: {
    funktionen: "Bundesministerium der Finanzen, Funktionenplan mit allgemeinen Vorschriften, Stand 12.11.2024",
    gruppen: "Bundesministerium der Finanzen, Gruppierungsplan mit allgemeinen Vorschriften, Stand 10.11.2026",
    url: "https://www.bundesfinanzministerium.de/Web/DE/Themen/Oeffentliche_Finanzen/Bundeshaushalt/Haushaltsrecht_und_Haushaltssystematik/haushaltsrecht_systematik.html",
  },
  funktionen: f,
  gruppen: g,
};
writeFileSync("data/plaene.json", JSON.stringify(plaene, null, 1));
console.log(`Funktionen: ${Object.keys(f).length}, Gruppen: ${Object.keys(g).length}`);

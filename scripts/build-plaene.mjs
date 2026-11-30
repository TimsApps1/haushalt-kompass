// Baut data/plaene.json (Namen der Funktionen und Gruppen) aus den amtlichen PDFs des BMF.
// Aufruf:
//   pdftotext -layout funktionenplan.pdf .cache/f.txt
//   pdftotext -layout gruppierungsplan.pdf .cache/g.txt
//   node scripts/build-plaene.mjs
// Quellen: BMF, Funktionenplan (Stand 12.11.2024) und Gruppierungsplan (Stand 10.11.2026),
// https://www.bundesfinanzministerium.de → Haushaltsrecht und Haushaltssystematik
// Zusammengefasste Nummern („11/12“, „03 / 04“, „51 bis 54“, „523 bis 546“) bekommen alle denselben Namen.
import { readFileSync, writeFileSync } from "node:fs";

const LABEL = /\s{2,}(?:Hauptfunktion|Oberfunktion(?:en)?|Funk ?tion(?:en)?|Hauptgruppe|Obergruppe(?:n)?|Gruppe(?:n)?)\b.*$/;

function parse(text) {
  const out = {};
  const zeilen = text.split("\n");
  for (let i = 0; i < zeilen.length; i++) {
    const m = /^(\d{1,3}(?:\s*\/\s*\d{1,3})?|\d{1,3}\s+bis(?:\s+\d{1,3})?)\s{2,}(\S.*?)\s*$/.exec(zeilen[i]);
    if (!m) continue;
    let codeTeil = m[1];
    let rest = m[2];
    const lab = LABEL.exec(" " + rest.replace(/^/, " "));
    const hatLabel = LABEL.test("  " + rest) || /\s{2,}(Haupt|Ober)?(funktion|gruppe)/i.test(rest);
    if (hatLabel) rest = ("  " + rest).replace(LABEL, "").trim();
    else if (/\s{2,}/.test(rest)) continue;
    let j = i + 1;
    if (/bis$/.test(codeTeil)) { // Ende des Bereichs steht in der nächsten Zeile
      const e = /^(\d{1,3})\s*$/.exec(zeilen[j] || "");
      if (!e) continue;
      codeTeil += " " + e[1];
      j++;
    }
    let name = rest.trim();
    for (; j < zeilen.length; j++) {
      const z = zeilen[j];
      if (!/^ {11}\S/.test(z)) break;
      const t = z.trim();
      name += /[a-zäöüß]-$/.test(name) && /^[a-zäöü]/.test(t) ? t : " " + t;
    }
    name = name.replace(/\s+/g, " ");
    // Codes auflösen
    let codes;
    const bis = /^(\d{1,3})\s+bis\s+(\d{1,3})$/.exec(codeTeil);
    if (bis) {
      const [a, b] = [+bis[1], +bis[2]];
      const len = bis[1].length;
      codes = [];
      for (let c = a; c <= b; c++) codes.push(String(c).padStart(len, "0"));
    } else codes = codeTeil.split("/").map((c) => c.trim());
    for (const c of codes) if (!out[c]) out[c] = name;
  }
  return out;
}

const f = parse(readFileSync(".cache/f.txt", "utf8"));
const g = parse(readFileSync(".cache/g.txt", "utf8"));
for (const c of "012345678") if (!f[c]) throw new Error("Hauptfunktion fehlt: " + c);
for (const c of "0123456789") if (!g[c]) throw new Error("Hauptgruppe fehlt: " + c);
writeFileSync("data/plaene.json", JSON.stringify({
  quelle: {
    funktionen: "Bundesministerium der Finanzen, Funktionenplan mit allgemeinen Vorschriften, Stand 12.11.2024",
    gruppen: "Bundesministerium der Finanzen, Gruppierungsplan mit allgemeinen Vorschriften, Stand 10.11.2026",
    url: "https://www.bundesfinanzministerium.de/Web/DE/Themen/Oeffentliche_Finanzen/Bundeshaushalt/Haushaltsrecht_und_Haushaltssystematik/haushaltsrecht_systematik.html",
  },
  funktionen: f,
  gruppen: g,
}, null, 1));
console.log(`Funktionen: ${Object.keys(f).length}, Gruppen: ${Object.keys(g).length}`);

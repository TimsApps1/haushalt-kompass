// Laden der Haushaltsdaten und Aufbau der Bäume für die drei Sichten.
//
// Ein Datensatz (data/<pfad>.json) enthält flache Zeilen, eine pro Haushaltstitel:
//   [ea, kap, titel, bezeichnung, fkz, grp, betrag]
//   ea    "A" = Ausgabe, "E" = Einnahme
//   kap   Kapitel (die ersten zwei Ziffern sind der Einzelplan), bei Kommunen der Produktbereich
//   titel Titelnummer, z. B. "63601" (die ersten drei Ziffern sind die Gruppe)
//   fkz   Funktionenkennziffer (dreistellig), "" wenn unbekannt
//   grp   Gruppierungsnummer (dreistellig), "" wenn unbekannt
//   betrag in Euro
// Daraus baut buildTree() je nach Sicht einen Baum:
//   aufgabe  Hauptfunktion → Oberfunktion → Funktion → Titel
//   ressort  Einzelplan → Kapitel → Titel
//   art      Hauptgruppe → Obergruppe → Gruppe → Titel

const cache = new Map();

export async function loadJSON(path) {
  if (cache.has(path)) return cache.get(path);
  const p = fetch("data/" + path, { cache: "no-cache" }).then((r) => {
    if (!r.ok) throw new Error(`Datei data/${path} nicht gefunden (${r.status})`);
    return r.json();
  });
  cache.set(path, p);
  p.catch(() => cache.delete(path));
  return p;
}

export const index = () => loadJSON("haushalte.json");
export const plaene = () => loadJSON("plaene.json");

export function findHaushalt(idx, id) {
  return idx.haushalte.find((h) => h.id === id);
}

/** Alle Datensatz-Einträge eines Haushalts (optional gefiltert). */
export function eintraege(h, { teil, art } = {}) {
  return (h.datensaetze || []).filter((d) => (!teil || (d.teil || "kern") === teil) && (!art || d.art === art));
}

export function findEintrag(h, teil, jahr, art) {
  return eintraege(h, { teil, art }).find((d) => d.jahr === jahr);
}

export async function dataset(eintrag) {
  const ds = await loadJSON(eintrag.datei);
  if (!ds._idx) {
    ds._idx = true;
    ds.meta = { ...eintrag, ...ds.meta };
  }
  return ds;
}

/** Bezugsgröße (Einwohner, BIP) für ein Jahr; nimmt das nächstliegende vorhandene Jahr. */
export function bezug(h, feld, jahr) {
  const reihe = h[feld];
  if (!reihe) return null;
  if (reihe[jahr] != null) return { wert: reihe[jahr], jahr };
  const jahre = Object.keys(reihe).map(Number).sort((a, b) => Math.abs(a - jahr) - Math.abs(b - jahr));
  return jahre.length ? { wert: reihe[jahre[0]], jahr: jahre[0], ersatz: true } : null;
}

const SICHT_EBENEN = {
  ressort: [(z) => z[1].slice(0, 2), (z) => z[1]],
  aufgabe: [(z) => (z[4] || "?")[0], (z) => (z[4] ? z[4].slice(0, 2) : "?"), (z) => z[4] || "?"],
  art: [(z) => (z[5] || "?")[0], (z) => (z[5] ? z[5].slice(0, 2) : "?"), (z) => z[5] || "?"],
};
const SICHT_PREFIX = { ressort: ["ep", "kap"], aufgabe: ["f1", "f2", "f3"], art: ["g1", "g2", "g3"] };

export function sichtVerfuegbar(ds, sicht) {
  const s = ds.meta.sichten || ["aufgabe", "ressort", "art"];
  return s.includes(sicht);
}

function nameFuer(prefix, code, ds, pl) {
  const d = ds.dict || {};
  if (code === "?") return "Ohne Zuordnung";
  switch (prefix) {
    case "ep": return d.ep?.[code] || `Einzelplan ${code}`;
    case "kap": return d.kap?.[code] || `Kapitel ${code}`;
    case "f1": case "f2": case "f3": return d.fkz?.[code] || pl?.funktionen?.[code] || null;
    case "g1": case "g2": case "g3": return d.grp?.[code] || pl?.gruppen?.[code] || null;
  }
  return code;
}

/**
 * Baut den Baum für Sicht und Richtung (A/E).
 * Jeder Knoten: { id, code, name, wert, flaeche, kinder, ebene, eltern, zeile? }
 * wert = Summe (netto, kann negativ sein), flaeche = Summe der positiven Teile (für Kachelgrößen).
 */
export function buildTree(ds, sicht, ea, pl) {
  const key = `${sicht}|${ea}`;
  ds._trees = ds._trees || {};
  if (ds._trees[key]) return ds._trees[key];
  let ebenen = SICHT_EBENEN[sicht];
  let prefixe = SICHT_PREFIX[sicht];
  if (sicht === "ressort" && ds.meta.ohneEinzelplan) { ebenen = ebenen.slice(1); prefixe = prefixe.slice(1); }
  const root = { id: "root", name: ea === "E" ? "Einnahmen" : "Ausgaben", wert: 0, flaeche: 0, kinder: [], ebene: 0, map: new Map() };
  const spalte = { ressort: 1, aufgabe: 4, art: 5 }[sicht];
  for (const z of ds.zeilen) {
    if (z[0] !== ea) continue;
    if (ds.meta.zeilenJeSicht && !z[spalte]) continue; // Zeile gehört zu einer anderen Gliederung
    let node = root;
    for (let i = 0; i < ebenen.length; i++) {
      const code = ebenen[i](z);
      const id = `${prefixe[i]}:${code}`;
      let k = node.map.get(id);
      if (!k) {
        const nm = nameFuer(prefixe[i], code, ds, pl) || (node.id !== "root" ? node.name : (prefixe[i][0] === "f" ? `Funktion ${code}` : `Gruppe ${code}`));
        k = { id, code, name: nm, wert: 0, flaeche: 0, kinder: [], ebene: i + 1, map: new Map(), eltern: node, art: prefixe[i] };
        node.map.set(id, k);
        node.kinder.push(k);
      }
      node = k;
    }
    if (!z[2]) { node.eigen = (node.eigen || 0) + z[6]; continue; } // nur bis zur Funktion bekannt
    const tid = `t:${z[1]}:${z[2]}`;
    const blatt = { id: tid, code: z[2], name: z[3] || `Titel ${z[2]}`, wert: z[6], flaeche: Math.max(0, z[6]), kinder: [], ebene: ebenen.length + 1, eltern: node, art: "titel", zeile: z };
    node.kinder.push(blatt);
  }
  // Summen von unten nach oben
  (function summe(n) {
    if (!n.kinder.length) {
      if (n.eigen != null) { n.wert = n.eigen; n.flaeche = Math.max(0, n.eigen); }
      return;
    }
    n.wert = 0; n.flaeche = 0;
    for (const k of n.kinder) { summe(k); n.wert += k.wert; n.flaeche += Math.max(0, k.flaeche); }
    n.kinder.sort((a, b) => b.flaeche - a.flaeche || b.wert - a.wert);
    delete n.map;
  })(root);
  ds._trees[key] = root;
  return root;
}

/**
 * Kinder für die Kachelansicht: große Posten einzeln, der lange Schwanz kleiner Posten
 * wird zu „Übrige (n Posten)“ zusammengefasst. Das Ergebnis wird am Knoten gemerkt.
 */
// Wie stark kleine Posten zusammengefasst werden; die App setzt das passend zur Bildschirmgröße.
let FALTUNG = { max: 30, anteil: 0.004 };
export function setzeFaltung(f) { FALTUNG = { ...FALTUNG, ...f }; }

/**
 * Kinder für die Kachelansicht: große Posten einzeln, kleine werden zu „Übrige (n Posten)“
 * zusammengefasst. Antippen von „Übrige“ zeigt diese Posten dann groß.
 */
export function gefaltet(n, f = FALTUNG) {
  const key = `${f.max}|${f.anteil}`;
  if (n._gefaltet && n._gefaltetKey === key) return n._gefaltet;
  n._gefaltetKey = key;
  const pos = n.kinder.filter((k) => k.flaeche > 0);
  const grenze = n.flaeche * f.anteil;
  let i = 0;
  while (i < pos.length && i < f.max && pos[i].flaeche >= grenze) i++;
  if (pos.length - i < 2) return (n._gefaltet = pos); // ein einzelner Rest lohnt keine Sammelkachel
  const zeigen = pos.slice(0, i);
  const rest = pos.slice(i);
  const r = { id: `rest:${n.id}`, code: "", name: `Übrige (${rest.length} Posten)`, kinder: rest, eltern: n, ebene: n.ebene + 1, art: "rest", synthetisch: true };
  r.wert = rest.reduce((s, k) => s + k.wert, 0);
  r.flaeche = rest.reduce((s, k) => s + k.flaeche, 0);
  zeigen.push(r);
  return (n._gefaltet = zeigen);
}

/** Knoten im Baum über eine Liste von IDs finden. Fehlende Stufen werden übersprungen. */
export function knotenFuerPfad(root, pfad) {
  let n = root;
  const gefunden = [];
  for (const id of pfad || []) {
    const k = n.kinder.find((x) => x.id === id) || (id.startsWith("rest:") ? gefaltet(n).find((x) => x.id === id) : null);
    if (!k) break;
    n = k;
    gefunden.push(id);
  }
  return { knoten: n, pfad: gefunden };
}

/** Knoten mit gleicher ID irgendwo im Baum (für Vorjahresvergleich und Zeitreihen). */
export function findeKnoten(root, id) {
  if (root.id === id) return root;
  const stack = [root];
  while (stack.length) {
    const n = stack.pop();
    for (const k of n.kinder) {
      if (k.id === id) return k;
      if (k.kinder.length) stack.push(k);
    }
  }
  return null;
}

export function pfadVon(knoten) {
  const p = [];
  for (let n = knoten; n && n.id !== "root"; n = n.eltern) p.unshift(n);
  return p;
}

/** Volltextsuche über Titel und Gliederungsnamen. */
// Alltagswörter → Wörter, die in amtlichen Titeln stehen
const SYNONYME = {
  bafög: ["ausbildungsförderung"], ausbildungsförderung: ["bafög"], autobahn: ["fernstraße", "autobahn"], autobahnen: ["fernstraße"],
  bundeswehr: ["verteidigung", "streitkräfte", "bundeswehr"], militär: ["verteidigung", "streitkräfte"], rente: ["rentenversicherung", "rente"],
  bürgergeld: ["grundsicherung für arbeitsuchende", "bürgergeld"], grundsicherung: ["grundsicherung", "bürgergeld"], hartz: ["bürgergeld"],
  bahn: ["eisenbahn", "schiene"], zug: ["eisenbahn"], schule: ["schul"], kita: ["kindertages", "kinderbetreuung", "tageseinrichtungen für kinder"], kitas: ["kindertages", "kinderbetreuung", "tageseinrichtungen für kinder"], kindergarten: ["kindertages", "tageseinrichtungen für kinder"], polizei: ["polizei", "bundespolizei"],
  zinsen: ["zinsen", "zinsausgaben"], schulden: ["schulden", "kredit", "zinsen"], ukraine: ["ukraine"], klima: ["klima"], wohngeld: ["wohngeld"],
};
function passt(text, wort) {
  return text.includes(wort) || (SYNONYME[wort] || []).some((s) => text.includes(s));
}
export function suche(ds, sicht, pl, q, max = 60) {
  const w = q.toLowerCase().trim().split(/\s+/).filter((x) => x.length > 2 || /\d/.test(x));
  if (!w.length) return [];
  const treffer = [];
  for (const ea of ["A", "E"]) {
    const root = buildTree(ds, sicht, ea, pl);
    const stack = [...root.kinder];
    while (stack.length) {
      const n = stack.pop();
      const text = (n.name + " " + (n.zeile ? `${n.zeile[1]} ${n.zeile[2]}` : n.code)).toLowerCase();
      if (w.every((x) => passt(text, x))) treffer.push({ knoten: n, ea });
      stack.push(...n.kinder);
    }
  }
  // Treffer im Namen selbst (statt über Synonyme) zuerst, dann nach Betrag
  const direkt = (t) => w.every((x) => t.knoten.name.toLowerCase().includes(x)) ? 1 : 0;
  treffer.sort((a, b) => direkt(b) - direkt(a) || Math.abs(b.knoten.wert) - Math.abs(a.knoten.wert));
  return treffer.slice(0, max);
}

/** Kapitelnummer lesbar: Bund "1101", NRW "03110" → "03 110", Berlin-Bezirk "313300" → "3300" */
export function kapLesbar(k) {
  if (!k) return "";
  if (k.length === 5) return `${k.slice(0, 2)} ${k.slice(2)}`;
  if (k.length === 6) return k.slice(2);
  return k;
}

/** Titelnummer lesbar: "63601" → "636 01" */
export function titelLesbar(t) {
  return t && t.length === 5 ? `${t.slice(0, 3)} ${t.slice(3)}` : t || "";
}

// Haushalt-Kompass: Ansichten, Zustand und Bedienung.
import * as D from "./data.js";
import * as F from "./format.js";
import { renderTreemap } from "./treemap.js";
import { rangliste, linien, segmentbalken, gruppenbalken, tabelle, SERIEN, legende } from "./charts.js";
import { offscreenSvg, alsPng, teilen, balkenSvg } from "./share.js";
import { settings } from "./settings.js";
import * as KI from "./ai.js";
import { aktualisieren } from "./update.js";

const $ = (s, r = document) => r.querySelector(s);
function h(tag, attrs = {}, ...kinder) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "text") e.textContent = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kinder.flat()) if (k != null && k !== false) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}

const SICHTEN = { aufgabe: "Aufgaben", ressort: "Ministerien", art: "Kostenart" };
const SICHT_KNOPF = { aufgabe: "Wofür", ressort: "Ministerien", art: "Kostenart" };
// Kurznamen für die oberste Ebene (amtlicher Name steht im Detailbereich)
const KURZ_F1 = { 0: "Verwaltung und Sicherheit", 1: "Bildung, Forschung, Kultur", 2: "Soziales, Familie, Arbeit", 3: "Gesundheit, Umwelt, Sport", 4: "Wohnen und Städtebau", 5: "Landwirtschaft und Forsten", 6: "Energie, Wasser, Wirtschaft", 7: "Verkehr und Kommunikation", 8: "Finanzen: Steuern, Zinsen, Rücklagen" };
const KURZ_G1 = { 0: "Steuern und Abgaben", 1: "Gebühren, Zinsen, Verkäufe", 2: "Zuweisungen und Zuschüsse", 3: "Kredite, Rücklagen, Investitionszuschüsse", 4: "Personal", 5: "Sachausgaben, Militärbeschaffung, Zinsen", 6: "Zuweisungen und Zuschüsse", 7: "Bauten", 8: "Investitionen und Förderung", 9: "Besondere Finanzierungsausgaben" };
const HERAUSGEBER = { bund: "Bundesministerium der Finanzen", nrw: "Finanzministerium NRW", by: "Bayerisches Finanzministerium", be: "Senatsverwaltung für Finanzen Berlin", st: "Finanzministerium Sachsen-Anhalt", iserlohn: "Stadt Iserlohn" };
const KUERZEL = { bund: "Bund", nrw: "NRW", by: "BY", be: "BE", st: "ST", iserlohn: "IS" };
const INFO = {
  zahlen: "Plan: So viel darf laut Haushaltsgesetz ausgegeben werden. Ausgegeben: Was am Jahresende wirklich geflossen ist. Das steht erst einige Monate später fest.",
  bereich: "Sondertöpfe (Sondervermögen) sind eigene Kassen neben dem normalen Haushalt, etwa für die Bundeswehr oder für Infrastruktur, meist über Kredite finanziert. Sie werden getrennt gezeigt, damit nichts doppelt zählt.",
  sicht: "Wofür: nach Aufgaben wie Bildung oder Soziales, einheitlich in Bund und Ländern. Ministerien: nach den Ressorts, die das Geld verwalten. Kostenart: Personal, Zuschüsse, Bauten, Zinsen.",
  einheit: "Euro: der Betrag. Prozent: Anteil am ganzen Haushalt. Pro Kopf: Betrag geteilt durch die Einwohnerzahl. Anteil am BIP: im Verhältnis zur Wirtschaftsleistung.",
  bip: "BIP (Bruttoinlandsprodukt): der Wert aller Waren und Dienstleistungen, die in einem Jahr erwirtschaftet werden.",
};
function kurzname(k) {
  if (!k) return null;
  if (k.art === "f1") return KURZ_F1[k.code] || null;
  if (k.art === "g1" && haushalt()?.art !== "kommune") return KURZ_G1[k.code] || null;
  if (k.art === "ep") return ministeriumKurz(k.name);
  return null;
}
function anzeigeName(k) { return kurzname(k) || k.name; }
/** Kürzerer Name für Kacheln: ohne Klammerzusätze und Abkürzungen wie „u. Ä.“. */
function kachelName(k) {
  if (k.synthetisch) return k.name;
  const n = anzeigeName(k).replace(/\s*\([^)]*\)/g, "").replace(/\s*einschl\.\s*/g, " mit ").replace(/\s*(u\. ?Ä\.|und dgl\.|dgl\.|usw\.)/g, "").replace(/\s+/g, " ").replace(/ und und /g, " und ").trim();
  return n || anzeigeName(k);
}
function ministeriumKurz(n) {
  if (/^(Bundes)?[Mm]inisterium des Innern/.test(n)) return "Inneres" + n.replace(/^(Bundes)?[Mm]inisterium des Innern/, "");
  const m = /^(?:Bundesministerium|Ministerium|Senatsverwaltung) (?:für|der|des) (.+)$/.exec(n);
  return m ? m[1].charAt(0).toUpperCase() + m[1].slice(1) : null;
}
const EINHEITEN = { eur: "Euro", pct: "Prozent", kopf: "pro Kopf", bip: "Anteil am BIP" };
const ART_TEXT = { soll: "Plan (Soll)", ist: "Ausgegeben (Ist)" };
const STATUS_TEXT = { beschlossen: "beschlossen", entwurf: "Entwurf", vorlaeufig: "vorläufig", abgeschlossen: "abgeschlossen" };

// ---------- Zustand (steht auch in der Adresszeile, damit Links genau diese Ansicht öffnen) ----------
const START = { tab: "haushalt", h: "bund", t: "kern", j: null, a: "soll", r: "A", s: "aufgabe", e: "eur", p: [], v: "kacheln", vg: null, f: null };
const S = { ...START };
let pushNaechstes = false;
let scrollZiel = null; // "karte" | "detail" nach dem nächsten Zeichnen
function ausHash() {
  const q = new URLSearchParams(location.hash.slice(1));
  Object.assign(S, START, { p: [] });
  for (const k of Object.keys(S)) if (q.has(k)) S[k] = q.get(k);
  S.j = S.j ? +S.j : null;
  S.p = typeof S.p === "string" ? S.p.split(",").filter(Boolean) : S.p || [];
  S.vg = typeof S.vg === "string" ? S.vg.split(",").filter(Boolean) : S.vg;
}
function inHash() {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(S)) {
    if (v == null || (Array.isArray(v) && !v.length)) continue;
    q.set(k, Array.isArray(v) ? v.join(",") : v);
  }
  const url = "#" + q.toString();
  if (pushNaechstes && url !== location.hash) history.pushState(null, "", url);
  else history.replaceState(null, "", url);
  pushNaechstes = false;
}
/** Neue Ansicht mit Eintrag im Browserverlauf (Zurück-Geste führt hierher zurück). */
function navigiere(ziel) { pushNaechstes = true; if (ziel) scrollZiel = ziel; render(); }

let IDX, PL;
const app = () => $("#app");
const tip = () => $("#tooltip");

// ---------- Tooltip ----------
function zeigeTip(inhalt, ev, anker) {
  const t = tip();
  if (!inhalt) { t.hidden = true; return; }
  t.textContent = "";
  t.append(...[inhalt].flat());
  t.hidden = false;
  const r = anker ? anker.getBoundingClientRect() : { left: ev.clientX, top: ev.clientY, width: 0, height: 0 };
  const tw = t.offsetWidth, th = t.offsetHeight;
  let x = r.left + r.width / 2 + 14, y = r.top + (anker ? r.height / 2 : 0) + 14;
  if (x + tw > innerWidth - 8) x = Math.max(8, r.left - tw - 14);
  if (y + th > innerHeight - 8) y = Math.max(8, r.top - th - 14);
  t.style.left = x + "px"; t.style.top = y + "px";
}
function tipZeilen(wert, name, sub) {
  return [h("div", { class: "tip-wert" }, wert), h("div", { class: "tip-name" }, name), sub ? h("div", { class: "tip-sub" }, sub) : null].filter(Boolean);
}

// ---------- Hilfen für den aktuellen Datensatz ----------
function sichtbar() { return IDX.haushalte.filter((x) => x.datensaetze?.length); }
function haushalt() { const x = D.findHaushalt(IDX, S.h); return x?.datensaetze?.length ? x : sichtbar()[0]; }
function teile(hh) {
  const ids = [...new Set((hh.datensaetze || []).map((d) => d.teil || "kern"))];
  return ids.map((id) => ({ id, name: hh.teile?.[id]?.name || (id === "kern" ? "Kernhaushalt" : id) }));
}
function jahre(hh, teil, art) { return D.eintraege(hh, { teil, art }).map((d) => d.jahr).sort((a, b) => b - a); }

/** Sorgt dafür, dass Jahr/Art/Teil zum Haushalt passen. */
function normalisieren() {
  const hh = haushalt();
  S.h = hh.id;
  if (!teile(hh).some((t) => t.id === S.t)) S.t = "kern";
  let js = jahre(hh, S.t, S.a);
  if (!js.length) { S.a = S.a === "soll" ? "ist" : "soll"; js = jahre(hh, S.t, S.a); }
  if (!js.includes(S.j)) {
    // Standard: das aktuelle Jahr, wenn vorhanden, sonst das neueste
    const jetzt = new Date().getFullYear();
    S.j = js.includes(jetzt) ? jetzt : js[0];
  }
}

async function aktuellerDatensatz() {
  const hh = haushalt();
  const e = D.findEintrag(hh, S.t, S.j, S.a);
  if (!e) return null;
  return D.dataset(e);
}

function bezugswerte(hh, jahr) {
  return { einwohner: D.bezug(hh, "einwohner", jahr)?.wert, bip: D.bezug(hh, "bip", jahr)?.wert };
}

/** „Ausgaben/Einnahmen“, bei Kommunen „Aufwendungen/Erträge“. */
function wort(ea, hh = haushalt()) {
  const k = hh?.art === "kommune";
  return ea === "E" ? (k ? "Erträge" : "Einnahmen") : (k ? "Aufwendungen" : "Ausgaben");
}
function dativ(n) { return /e$/.test(n) ? n + "n" : n; }

function wertIn(wert, gesamt, hh, jahr, einheit = S.e) {
  return F.inEinheit(wert, einheit, { gesamt, ...bezugswerte(hh, jahr) });
}
function wertText(wert, gesamt, hh, jahr, kurz, einheit = S.e) {
  return F.fmtEinheit(wertIn(wert, gesamt, hh, jahr, einheit), einheit, kurz);
}

function quelleText(ds) {
  const m = ds.meta;
  const q = (m.quellen || [])[0];
  return `Quelle: ${q ? q.titel : "–"}${m.lizenz ? " (" + m.lizenz + ")" : ""} · Datenstand ${F.datum(m.stand)}`;
}

// ---------- Kopf: Tabs ----------
function renderTabs() {
  const nav = $("#tabs");
  nav.textContent = "";
  const tabs = [["haushalt", "Haushalt"], ["verlauf", "Verlauf"], ["vergleich", "Vergleich"], ["quellen", "Quellen"]];
  for (const [id, name] of tabs) {
    nav.append(h("button", { class: "tab" + (S.tab === id ? " aktiv" : ""), "aria-current": S.tab === id ? "page" : null, onclick: () => { S.tab = id; navigiere(); } }, name));
  }
  const zahn = $("#zahnrad");
  zahn.classList.toggle("aktiv", S.tab === "einstellungen");
  zahn.onclick = () => { S.tab = "einstellungen"; navigiere(); };
}

// ---------- Filterzeile ----------
function info(text) {
  const knopf = h("button", { class: "info", type: "button", "aria-label": "Was heißt das?", "aria-expanded": "false" }, "i");
  const blase = h("span", { class: "info-text", role: "note", hidden: true }, text);
  blase.addEventListener("click", (e) => { e.stopPropagation(); blase.hidden = true; knopf.setAttribute("aria-expanded", "false"); });
  knopf.addEventListener("click", (e) => {
    e.preventDefault(); e.stopPropagation();
    const auf = blase.hidden;
    document.querySelectorAll(".info-text").forEach((x) => (x.hidden = true));
    document.querySelectorAll(".info[aria-expanded]").forEach((x) => x.setAttribute("aria-expanded", "false"));
    blase.hidden = !auf;
    knopf.setAttribute("aria-expanded", String(auf));
  });
  return h("span", { class: "info-wrap" }, knopf, blase);
}
function feldName(label, infoText) {
  return h("span", { class: "feld-name" }, label, infoText ? info(infoText) : null);
}
function auswahl(label, wert, optionen, onchange, infoText) {
  const sel = h("select", { "aria-label": label, onchange: (e) => onchange(e.target.value) });
  for (const [v, t] of optionen) sel.append(h("option", { value: v, selected: String(v) === String(wert) }, t));
  return h("div", { class: "feld" }, feldName(label, infoText), sel);
}
function schalter(label, wert, optionen, onchange, infoText) {
  const g = h("div", { class: "schalter", role: "group", "aria-label": label });
  for (const [v, t] of optionen) g.append(h("button", { class: v === wert ? "an" : "", "aria-pressed": v === wert ? "true" : "false", onclick: () => onchange(v) }, t));
  return h("div", { class: "feld" }, label ? feldName(label, infoText) : null, g);
}

let mehrOffen = false;
let filterOffen = false;
function standardSicht(ds, r) {
  const hat = (x) => ds && D.sichtVerfuegbar(ds, x);
  if (r === "E" && hat("art")) return "art";
  return ["aufgabe", "ressort", "art"].find(hat) || "ressort";
}
function filterzeile(ds) {
  const hh = haushalt();
  const leiste = h("div", { class: "filterleiste" });
  const z = h("div", { class: "filter" });
  z.append(auswahl("Haushalt", S.h, sichtbar().map((x) => [x.id, x.name]), (v) => { S.h = v; S.p = []; S.f = null; S.t = "kern"; navigiere(); }));
  const tl = teile(hh);
  const arten = ["soll", "ist"].filter((a) => jahre(hh, S.t, a).length);
  const alleJahre = [...new Set(arten.flatMap((a) => jahre(hh, S.t, a)))].sort((a, b) => b - a);
  z.append(auswahl("Jahr", S.j, alleJahre.map((j) => {
    const e = D.findEintrag(hh, S.t, j, S.a);
    return [j, j + (e?.status === "entwurf" ? " (Entwurf)" : "") + (!e ? (S.a === "soll" ? " (nur Ausgegeben)" : " (nur Plan)") : "")];
  }), (v) => { S.j = +v; S.f = null; if (!D.findEintrag(hh, S.t, S.j, S.a)) S.a = S.a === "soll" ? "ist" : "soll"; navigiere(); }));
  z.append(schalter("Zeigen", S.r, [["A", wort("A", hh)], ["E", wort("E", hh)], ["AE", "Beides"]], (v) => {
    S.r = v; S.p = []; S.f = null;
    if (v !== "AE") S.s = standardSicht(ds, v);
    navigiere();
  }));

  const mehr = h("div", { class: "filter filter-mehr" });
  let geaendert = 0;
  if (tl.length > 1) {
    mehr.append(auswahl("Bereich", S.t, tl.map((t) => [t.id, t.id === "kern" ? "Normaler Haushalt" : "Sondertöpfe (Sondervermögen)"]), (v) => { S.t = v; S.p = []; S.f = null; navigiere(); }, INFO.bereich));
    if (S.t !== "kern") geaendert++;
  }
  if (arten.length > 1) {
    mehr.append(schalter("Zahlen", S.a, arten.map((a) => [a, a === "soll" ? "Plan" : "Ausgegeben"]), (v) => { S.a = v; S.f = null; navigiere(); }, INFO.zahlen));
    if (S.a !== "soll") geaendert++;
  }
  if (S.r !== "AE" && ds) {
    const sichten = Object.keys(SICHTEN).filter((k) => D.sichtVerfuegbar(ds, k)).map((k) => [k, k === "ressort" ? (ds.meta.ressortName || SICHT_KNOPF[k]) : SICHT_KNOPF[k]]);
    if (!sichten.some(([k]) => k === S.s)) S.s = standardSicht(ds, S.r);
    if (sichten.length > 1) {
      mehr.append(schalter("Aufteilen nach", S.s, sichten, (v) => { S.s = v; S.p = []; S.f = null; navigiere(); }, INFO.sicht));
      if (S.s !== standardSicht(ds, S.r)) geaendert++;
    }
  }
  const einh = Object.entries(EINHEITEN).filter(([k]) => (k !== "kopf" || hh.einwohner) && (k !== "bip" || hh.bip));
  mehr.append(auswahl("Einheit", S.e, einh, (v) => { S.e = v; navigiere(); }, INFO.einheit));
  if (S.e !== "eur") geaendert++;
  const det = h("details", { class: "mehr-einstellungen", open: mehrOffen || null },
    h("summary", {}, geaendert ? `Mehr Einstellungen (${geaendert} geändert)` : "Mehr Einstellungen"), mehr);
  det.addEventListener("toggle", () => { mehrOffen = det.open; });
  leiste.append(z, det);
  if (innerWidth < 600) {
    const kurz = [KUERZEL[hh.id] === "IS" ? "Iserlohn" : (KUERZEL[hh.id] || hh.name), S.j, S.r === "AE" ? "Beides" : wort(S.r, hh)].join(" · ");
    const klapp = h("details", { class: "filterleiste filter-klapp", open: filterOffen || null },
      h("summary", {}, h("span", { class: "filter-kurz" }, kurz), h("span", { class: "filter-aendern" }, "ändern")));
    klapp.addEventListener("toggle", () => { filterOffen = klapp.open; });
    leiste.classList.remove("filterleiste");
    klapp.append(leiste);
    return klapp;
  }
  return leiste;
}

// ---------- Ansicht „Haushalt“ ----------
function einstieg() {
  if (settings.get("einstiegZu")) return null;
  const geh = (ziel) => () => { settings.set("einstiegGenutzt", true); Object.assign(S, { t: "kern", a: "soll", j: null, e: "eur", v: "kacheln", f: null }, ziel); navigiere("karte"); };
  const klein = settings.get("einstiegGenutzt") || settings.get("kachelGetippt");
  const box = h(klein ? "details" : "section", { class: "einstieg" + (klein ? " klein" : ""), "aria-label": "So funktioniert es" });
  if (klein) box.append(h("summary", {}, "So funktioniert’s"));
  box.append(
    h("button", { class: "x", "aria-label": "Hinweis schließen", onclick: () => { settings.set("einstiegZu", true); box.remove(); } }, "×"),
    h("h2", {}, "Wofür gibt der Staat sein Geld aus?"),
    h("p", {}, "Jede Kachel ist ein Bereich: je größer, desto mehr Geld. Tippe sie an, um hineinzuschauen."),
    h("div", { class: "einstieg-knoepfe" },
      h("button", { class: "chip-knopf", onclick: geh({ h: "bund", r: "A", s: "aufgabe", p: [], v: "liste" }) }, "Wofür gibt der Bund am meisten aus?"),
      h("button", { class: "chip-knopf", onclick: geh({ h: "bund", r: "A", s: "aufgabe", p: ["f1:2", "f2:22"] }) }, "Was kostet die Rente?"),
      h("button", { class: "chip-knopf", onclick: geh({ h: "nrw", r: "A", s: "aufgabe", p: ["f1:1", "f2:11"] }) }, "Was gibt NRW für Schulen aus?"),
      h("button", { class: "chip-knopf", onclick: geh({ h: "iserlohn", r: "A", s: "ressort", p: ["ep:06"] }) }, "Was zahlt Iserlohn für Kinder und Jugend?"),
      h("button", { class: "chip-knopf", onclick: geh({ h: "bund", r: "AE", p: [] }) }, "Woher kommt das Geld?")));
  return box;
}

async function renderHaushalt() {
  normalisieren();
  const hh = haushalt();
  const root = app();
  let ds;
  try { ds = await aktuellerDatensatz(); } catch (e) { root.replaceChildren(filterzeile(null), fehlerBox(e)); return; }
  if (ds && S.r !== "AE" && !D.sichtVerfuegbar(ds, S.s)) S.s = standardSicht(ds, S.r);
  root.textContent = "";
  const ein = einstieg();
  if (ein) root.append(ein);
  root.append(filterzeile(ds));
  if (!ds) { root.append(h("p", { class: "leer" }, "Für diese Auswahl liegen noch keine Daten vor.")); return; }
  root.append(statuszeile(ds, hh));
  if (S.r === "AE") return renderBeides(root, ds, hh);

  faltungSetzen(geschaetzteDiagrammBreite());
  const baum = D.buildTree(ds, S.s, S.r, PL);
  if (!baum.kinder.length) {
    root.append(h("p", { class: "hinweis" }, `Für diese Auswahl enthält die Quelle keine ${wort(S.r, hh)}. ${ds.meta.hinweis || ""}`));
    return;
  }
  const { knoten, pfad } = D.knotenFuerPfad(baum, S.p);
  S.p = pfad;
  inHash();
  const gesamt = baum.wert;

  root.append(h("div", { class: "kopfbereich" }, heldenzahl(ds, hh, baum), suchfeld(ds)));

  const layout = h("div", { class: "layout" });
  const karte = h("section", { class: "karte haupt-karte", "aria-label": "Diagramm" });
  const detail = h("aside", { class: "detail", "aria-label": "Details" });
  layout.append(karte, detail);
  root.append(layout);

  // Kopf der Karte: Pfad, Überschrift, Darstellung
  const ansichtWahl = schalter("", S.v, [["kacheln", "Kacheln"], ["liste", "Liste"], ["tabelle", "Tabelle"]], (v) => { S.v = v; render(); });
  const teilenKnopf = h("button", { class: "knopf", onclick: () => bildTeilen(ds, hh, knoten, gesamt) }, "Bild teilen");
  const titel = knoten.id === "root" ? `${wort(S.r, hh)} nach ${S.s === "ressort" && ds.meta.ressortName ? dativ(ds.meta.ressortName) : SICHTEN[S.s]}` : anzeigeName(knoten);
  if (knoten.id !== "root") karte.append(brotkrumen(baum, knoten));
  karte.append(h("div", { class: "karte-kopf" }, h("h2", {}, titel, " ",
    h("span", { class: "titel-summe" }, `${F.euro(knoten.wert)}${knoten.id === "root" ? "" : ` · ${F.prozent((knoten.wert / gesamt) * 100)} aller ${wort(S.r, hh)}`}`)),
    h("div", { class: "karte-knoepfe" }, ansichtWahl, teilenKnopf)));
  const flaeche = h("div", { class: "diagramm" + (S.r === "E" ? " ea-E" : "") });
  karte.append(flaeche);
  if (S.v === "kacheln" && D.gefaltet(knoten).some((k) => k.synthetisch)) karte.append(h("p", { class: "hinweis" }, "Kleine Posten sind in der grauen Kachel „Übrige“ zusammengefasst. Tippe sie an, dann werden sie groß angezeigt. Alle Posten auf einen Blick zeigt die Liste."));
  if (S.v === "kacheln" && !settings.get("kachelGetippt")) karte.append(h("p", { class: "hinweis" }, "Tippe auf eine Kachel, um hineinzuschauen. Kacheln mit feinen Linien darin haben weitere Unterpunkte."));
  const zeichne = () => zeichneDiagramm(flaeche, knoten, gesamt, ds, hh);
  requestAnimationFrame(zeichne);
  beiGroesse(flaeche, zeichne);

  // Abzüge (negative Posten) sichtbar machen
  const neg = knoten.kinder.filter((k) => k.wert < 0);
  if (neg.length && S.v === "kacheln") {
    karte.append(h("p", { class: "hinweis" }, `Enthält ${neg.length === 1 ? "einen Abzugsposten" : neg.length + " Abzugsposten"} (zum Beispiel geplante Einsparungen ohne festen Zweck) von zusammen ${F.euro(neg.reduce((s, k) => s + k.wert, 0))}. Sie stehen in der Liste.`));
  }
  await renderDetail(detail, knoten, gesamt, ds, hh);
  const kleben = () => detail.classList.toggle("klebt", detail.scrollHeight < innerHeight - 128);
  kleben(); setTimeout(kleben, 400);
  const ziel = scrollZiel; scrollZiel = null;
  if (ziel === "detail" && innerWidth < 900) detail.scrollIntoView({ behavior: "smooth", block: "start" });
  else if (ziel === "karte") { const r = karte.getBoundingClientRect(); if (r.top < 60 || r.top > innerHeight * 0.6) karte.scrollIntoView({ behavior: "smooth", block: "start" }); }
}

function statuszeile(ds, hh) {
  const m = ds.meta;
  const q = (m.quellen || [])[0];
  const art = m.art === "ist" ? "Tatsächliche Zahlen" : m.status === "entwurf" ? "Entwurf" : "Beschlossener Plan";
  return h("div", { class: "status" },
    h("span", { class: "chip " + (m.status || "") }, `${art} ${m.jahr}`),
    h("span", { class: "status-quelle" }, `Quelle: ${HERAUSGEBER[hh.id] || "amtlich"}`),
    h("details", { class: "status-mehr" }, h("summary", {}, "Mehr zur Quelle"),
      h("p", {}, m.statusText ? m.statusText + ". " : "", `Datenstand ${F.datum(m.stand)}. `, q ? h("a", { href: q.url, target: "_blank", rel: "noopener" }, q.titel) : null)),
    m.hinweis ? h("p", { class: "status-hinweis" }, m.hinweis) : null);
}

function ankerSatz(p, name, r, hh) {
  const pct = F.prozent(p * 100);
  if (r === "E") return `Größte Quelle: „${name}“ mit ${pct}.`;
  const satz = p >= 0.45 ? "fast jeder zweite Euro" : p >= 0.3 ? "rund jeder dritte Euro" : p >= 0.23 ? "etwa jeder vierte Euro" : p >= 0.18 ? "etwa jeder fünfte Euro" : null;
  return satz ? `Größter Bereich: „${name}“, ${satz} (${pct}).` : `Größter Bereich: „${name}“ mit ${pct}.`;
}
function heldenzahl(ds, hh, baum) {
  const bz = bezugswerte(hh, S.j);
  const wrap = h("div", { class: "held" });
  wrap.append(h("div", { class: "held-ober" }, `${wort(S.r, hh)} ${ds.meta.jahr} · ${ds.meta.art === "ist" ? "tatsächlich" : ds.meta.status === "entwurf" ? "Entwurf" : "Plan"}`));
  const delta = h("span", { class: "held-delta", hidden: true });
  wrap.append(h("div", { class: "held-zeile" }, h("div", { class: "held-zahl" }, F.euro(baum.wert)), delta));
  const sub = [];
  if (bz.einwohner) sub.push(`${F.proKopf(baum.wert / bz.einwohner)} pro Kopf`);
  if (bz.bip) sub.push(`${F.prozent((baum.wert / bz.bip) * 100)} der Wirtschaftsleistung`);
  if (sub.length) {
    const text = sub.join(" · ");
    const i = text.lastIndexOf(" ");
    wrap.append(h("div", { class: "held-sub" }, text.slice(0, i + 1), h("span", { class: "nowrap" }, text.slice(i + 1), bz.bip ? info(INFO.bip) : null)));
  }
  const top = baum.kinder[0];
  if (top && baum.wert > 0) wrap.append(h("p", { class: "held-anker" }, ankerSatz(top.wert / baum.wert, anzeigeName(top), S.r, hh)));
  if (S.r === "E" && hh.art !== "kommune" && D.sichtVerfuegbar(ds, "art")) {
    const kr = D.findeKnoten(D.buildTree(ds, "art", "E", PL), "g2:32");
    wrap.append(h("p", { class: "held-hinweis" }, "Einnahmen und Ausgaben sind im Plan immer gleich hoch, weil auch Kredite als Einnahme zählen." + (kr && kr.wert > 0 ? ` ${ds.meta.jahr} sind ${F.euro(kr.wert)} neue Kredite am Kreditmarkt eingeplant.` : "")));
  }
  vorjahrWerte(ds, baum.id, baum).then((v) => {
    if (!v) return;
    delta.textContent = `${v.d >= 0 ? "▲" : "▼"} ${F.delta(v.d)} ggü. ${ds.meta.jahr - 1}`;
    delta.title = `${ds.meta.jahr - 1}: ${F.euro(v.alt)}`;
    delta.hidden = false;
  });
  return wrap;
}

/** Veränderung gegenüber dem Vorjahr (gleiche Zahlenart). */
async function vorjahrWerte(ds, knotenId, knoten) {
  const hh = haushalt();
  const e = D.findEintrag(hh, S.t, ds.meta.jahr - 1, ds.meta.art);
  if (!e) return null;
  try {
    const vds = await D.dataset(e);
    const sicht = D.sichtVerfuegbar(vds, S.s) ? S.s : standardSicht(vds, S.r);
    const vb = D.buildTree(vds, sicht, S.r === "AE" ? "A" : S.r, PL);
    const vk = knotenId === "root" ? vb : D.findeKnoten(vb, knotenId);
    if (!vk || !vk.wert) return null;
    return { d: ((knoten.wert - vk.wert) / Math.abs(vk.wert)) * 100, alt: vk.wert };
  } catch { return null; }
}

function suchfeld(ds) {
  const box = h("div", { class: "suche" });
  const ergebnis = h("ul", { class: "suche-liste", hidden: true });
  const input = h("input", { type: "search", placeholder: "Suchen: Bafög, Autobahn, Polizei …", "aria-label": "Im Haushalt suchen" });
  let timer;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const treffer = D.suche(ds, S.s, PL, input.value);
      ergebnis.textContent = "";
      ergebnis.hidden = !input.value.trim();
      if (/kita|kindergarten|kindertages/i.test(input.value) && haushalt().art === "bund") ergebnis.append(h("li", { class: "leer" }, "Kitas bezahlen vor allem Länder und Städte. Schau bei NRW, Berlin oder Iserlohn nach."));
      if (!treffer.length && input.value.trim()) ergebnis.append(h("li", { class: "leer" }, "Nichts gefunden. Tipp: Amtliche Titel nutzen oft andere Wörter, zum Beispiel „Fernstraßen“ statt „Autobahn“. Die Suche gilt für das gewählte Jahr und den gewählten Bereich."));
      for (const t of treffer) {
        const pfad = D.pfadVon(t.knoten);
        ergebnis.append(h("li", {}, h("button", { onclick: () => { S.r = t.ea; S.p = pfad.map((k) => k.id); S.p = t.knoten.kinder.length ? S.p : S.p.slice(0, -1); S.f = t.knoten.kinder.length ? null : t.knoten.id; navigiere(t.knoten.kinder.length ? "karte" : "detail"); } },
          h("span", { class: "s-name" }, t.knoten.name),
          h("span", { class: "s-pfad" }, wort(t.ea) + (pfad.length > 1 ? " › " : "") + pfad.slice(0, -1).map((k) => anzeigeName(k)).join(" › ")),
          h("span", { class: "s-wert" }, F.euro(t.knoten.wert)))));
      }
    }, 150);
  });
  box.append(input, ergebnis);
  return box;
}

function kuerzen(t, n) {
  if (t.length <= n) return t;
  const c = t.slice(0, n + 1);
  const i = c.lastIndexOf(" ");
  return (i > 0 ? c.slice(0, i) : t.split(" ")[0]).replace(/[,;:]$/, "") + " …";
}
function brotkrumen(baum, knoten) {
  const pfad = D.pfadVon(knoten);
  const nav = h("nav", { class: "krumen", "aria-label": "Wo du gerade bist" });
  const geh = (p) => () => { S.p = p; S.f = null; navigiere("karte"); };
  if (pfad.length) {
    const eltern = pfad.length > 1 ? pfad[pfad.length - 2] : null;
    nav.append(h("button", { class: "zurueck-knopf", onclick: geh(pfad.slice(0, -1).map((x) => x.id)) }, h("span", { "aria-hidden": "true" }, "← "), eltern ? `Zurück zu „${kuerzen(kachelName(eltern), 30)}“` : "Zurück zur Übersicht"));
  }
  const kette = h("div", { class: "kette" });
  kette.append(h("button", { onclick: geh([]) }, `${haushalt().name}: ${wort(S.r)}`));
  if (pfad.length > 2) kette.append(h("span", { class: "auslassung", "aria-hidden": "true" }, "› …"));
  pfad.forEach((k, i) => {
    const mitte = i < pfad.length - 2 ? " mitte" : "";
    kette.append(h("span", { class: "trenner" + mitte, "aria-hidden": "true" }, "›"));
    kette.append(i === pfad.length - 1 ? h("span", { class: "hier", "aria-current": "page" }, kachelName(k)) : h("button", { class: mitte.trim(), onclick: geh(pfad.slice(0, i + 1).map((x) => x.id)) }, kachelName(k)));
  });
  nav.append(kette);
  return nav;
}

function oeffne(k) {
  settings.set("kachelGetippt", true);
  if (k.kinder.length) {
    // Ebenen mit nur einem Kind überspringen
    let z = k;
    const ids = [...S.p, z.id];
    while (z.kinder.length === 1 && z.kinder[0].kinder.length) { z = z.kinder[0]; ids.push(z.id); }
    S.p = ids;
    S.f = null;
    navigiere("karte");
  } else {
    S.f = k.id;
    scrollZiel = "detail";
    render();
  }
}

function anteilText(k, knoten, gesamt) {
  if (knoten.id === "root") return `${F.prozent(gesamt ? (k.wert / gesamt) * 100 : 0)} aller ${wort(S.r)}`;
  return `${F.prozent(knoten.wert ? (k.wert / knoten.wert) * 100 : 0)} von „${anzeigeName(knoten)}“`;
}
/** Kachelhöhe zur Breite (gleiche Formel für Faltung und Zeichnen). */
function kachelHoehe(breite) {
  return breite < 600 ? Math.round(breite * 1.15) : Math.min(Math.max(320, breite * 0.62), Math.max(360, innerHeight * 0.62));
}
/** Nur so viele Kacheln einzeln zeigen, dass jede Platz für eine Beschriftung hat (etwa 80 × 48 px). */
function faltungSetzen(breite) {
  const flaecheGesamt = breite * kachelHoehe(breite);
  D.setzeFaltung({ max: breite < 600 ? 10 : 20, anteil: Math.min(0.07, (100 * 56) / flaecheGesamt) });
}
function geschaetzteDiagrammBreite() {
  const w = Math.min(innerWidth, 1240);
  return innerWidth <= 900 ? w - (innerWidth < 600 ? 52 : 72) : w - 32 - 360 - 20 - 40;
}
function zeichneDiagramm(flaeche, knoten, gesamt, ds, hh) {
  const breite = flaeche.clientWidth || 600;
  const wt = (k) => wertText(k.wert, gesamt, hh, ds.meta.jahr, true);
  if (S.v === "kacheln") {
    faltungSetzen(breite);
    const hoehe = kachelHoehe(breite);
    renderTreemap(flaeche, knoten, {
      breite, hoehe, wertText: wt, label: kachelName, ausgewaehlt: S.f,
      onOpen: oeffne,
      onHover: (k, ev, anker) => {
        if (!k) return zeigeTip(null);
        zeigeTip(tipZeilen(F.euro(k.wert), anzeigeName(k), `${anteilText(k, knoten, gesamt)}${k.kinder.length ? " · antippen zum Öffnen" : ""}`), ev, anker);
      },
    });
  } else if (S.v === "liste") {
    rangliste(flaeche, knoten.kinder.map((k) => ({
      id: k.id, name: anzeigeName(k), wert: wertIn(k.wert, gesamt, hh, ds.meta.jahr), text: wertText(k.wert, gesamt, hh, ds.meta.jahr),
      anteil: F.prozent(knoten.wert ? (k.wert / knoten.wert) * 100 : 0),
      klickbar: true, aktiv: k.id === S.f, k,
    })), { onClick: (it) => oeffne(it.k), max: 12 });
  } else {
    flaeche.textContent = "";
    const wrap = h("div", { class: "tabelle-wrap" });
    flaeche.append(wrap);
    tabelle(wrap, ["Posten", "Betrag", "Anteil", EINHEITEN[S.e] === "Euro" ? "" : EINHEITEN[S.e]].filter(Boolean), knoten.kinder.map((k) => [
      k.zeile ? `${k.name} (Kap. ${D.kapLesbar(k.zeile[1])}, Titel ${D.titelLesbar(k.zeile[2])})` : anzeigeName(k),
      F.euro(k.wert, { genau: true }),
      F.prozent(knoten.wert ? (k.wert / knoten.wert) * 100 : 0),
      S.e === "eur" ? null : wertText(k.wert, gesamt, hh, ds.meta.jahr),
    ].filter((x) => x !== null)));
  }
}

function beiGroesse(el, fn) {
  let w = 0, t;
  const ro = new ResizeObserver(() => {
    const nw = el.clientWidth;
    if (Math.abs(nw - w) < 8) return;
    w = nw;
    clearTimeout(t);
    t = setTimeout(fn, 120);
  });
  ro.observe(el);
  aufraeumen.push(() => ro.disconnect());
}
let aufraeumen = [];

// ---------- Detailbereich ----------
async function renderDetail(box, knoten, gesamt, ds, hh) {
  const fokus = S.f ? D.findeKnoten(knoten, S.f) : null;
  const k = fokus || knoten;
  const bz = bezugswerte(hh, ds.meta.jahr);
  box.textContent = "";
  const kopf = h("div", { class: "detail-kopf" });
  kopf.append(h("h2", {}, k.id === "root" ? `${haushalt().name}: ${wort(S.r, hh)} ${ds.meta.jahr}` : anzeigeName(k)));
  if (kurzname(k)) kopf.append(h("p", { class: "amtlich" }, `Amtlich: ${k.name}`));
  box.append(kopf);
  const dl = h("dl", { class: "werte" });
  const zeile = (dt, dd) => dl.append(h("dt", {}, dt), h("dd", {}, dd));
  zeile("Betrag", F.euro(k.wert, { genau: k.wert < 1e7 }));
  if (k.id !== "root") zeile(`Anteil an allen ${wort(S.r, hh)}`, F.prozent((k.wert / gesamt) * 100));
  if (k.eltern && k.eltern.id !== "root") zeile(`Anteil an „${anzeigeName(k.eltern)}“`, F.prozent((k.wert / k.eltern.wert) * 100));
  if (bz.einwohner) zeile("Pro Kopf", F.proKopf(k.wert / bz.einwohner));
  if (bz.bip) zeile("Anteil an der Wirtschaftsleistung", F.prozent((k.wert / bz.bip) * 100));
  const vj = h("dd", {}, "…");
  dl.append(h("dt", {}, `Vergleich zu ${ds.meta.jahr - 1}`), vj);
  box.append(dl);
  vorjahrWerte(ds, k.id, k).then((v) => {
    vj.textContent = "";
    if (!v) { vj.textContent = "keine Zahl"; return; }
    vj.append(h("div", {}, `${v.d >= 0 ? "▲" : "▼"} ${F.delta(v.d)}`), h("span", { class: "klein" }, `vorher ${F.euro(v.alt)}`));
  });
  if (bz.einwohner && k.wert > 0) box.append(h("p", { class: "anschaulich" }, F.anschaulich(k.wert, bz.einwohner)));

  // kleiner Verlauf
  const mini = h("div", { class: "mini" });
  box.append(h("section", { class: "detail-teil" }, h("h3", {}, "Entwicklung"), mini));
  zeitreihe(hh, S.t, S.s, S.r, k.id).then((r) => {
    if (!r.soll.length && !r.ist.length) { mini.append(h("p", { class: "leer" }, "Für andere Jahre gibt es hier keine Zahlen.")); return; }
    linien(mini, [
      r.ist.length ? { name: "Ausgegeben", farbe: SERIEN[0], punkte: r.ist } : null,
      r.soll.length ? { name: "Plan", farbe: SERIEN[0], gestrichelt: true, punkte: r.soll } : null,
    ].filter(Boolean), { breite: mini.clientWidth || 300, hoehe: 160, yFormat: F.euroKurz, tooltip: verlaufTip, titel: `Entwicklung ${anzeigeName(k)}` });
  });

  // Erklärung
  const erkTeil = h("section", { class: "detail-teil" }, h("h3", {}, "Was ist das?"));
  box.append(erkTeil);
  const erk = await erklaerung(hh, k);
  if (erk) {
    erkTeil.append(h("div", { class: "erklaerung" }, ...absatz(erk.text)), h("p", { class: "ki-hinweis" }, `Vorab von einer KI (Claude) geschrieben, Stand ${F.datum(erk.stand)}. Kann Fehler enthalten.`));
    if (erk.quellen?.length) erkTeil.append(quellenListe(erk.quellen));
  } else if (k.id === "root") {
    const art = { aufgabe: "nach Aufgaben wie Bildung, Soziales oder Verkehr", ressort: `nach ${ds.meta.ressortName ? dativ(ds.meta.ressortName) : "Ministerien"}`, art: "nach Kostenart: Personal, Zuschüsse, Bauten, Zinsen" }[S.s] || "";
    erkTeil.append(h("div", { class: "erklaerung" },
      h("p", {}, `Hier siehst du alle ${wort(S.r, hh)} von ${hh.name} im Jahr ${ds.meta.jahr}, aufgeteilt ${art}. Jede Kachel ist so groß wie ihr Anteil am Ganzen.`),
      h("p", {}, "Tippe eine Kachel an, um zu sehen, woraus sie besteht. Ganz unten in der Gliederung stehen die einzelnen Posten des Haushaltsplans, zum Beispiel ein bestimmter Zuschuss.")));
  } else {
    erkTeil.append(h("p", { class: "erklaerung" }, "Zu diesem Posten gibt es noch keine fertige Erklärung. Du kannst die KI fragen (dafür brauchst du einen eigenen Schlüssel, siehe Einstellungen)."));
  }
  erkTeil.append(h("button", { class: "knopf haupt breit", onclick: () => kiDialog(k, gesamt, ds, hh, erk) }, "KI fragen"));

  // Quelle und Fundstelle
  const q = (ds.meta.quellen || [])[0];
  const quelle = h("section", { class: "detail-teil" }, h("h3", {}, "Quelle"), h("p", { class: "quelle" },
    q ? h("a", { href: q.url, target: "_blank", rel: "noopener" }, q.titel) : "–",
    ` · Datenstand ${F.datum(ds.meta.stand)}` + (ds.meta.lizenz ? ` · Lizenz ${ds.meta.lizenz}` : "")));
  if (k.zeile) quelle.append(h("p", { class: "titelnr" }, "Fundstelle im Haushaltsplan: " + (k.zeile[1] ? `Kapitel ${D.kapLesbar(k.zeile[1])}` : "") + (k.zeile[2] ? ` · Titel ${D.titelLesbar(k.zeile[2])}` : "") + (k.zeile[4] ? ` · Funktion ${k.zeile[4]}` : "") + (k.zeile[5] ? ` · Gruppe ${k.zeile[5]}` : "")));
  box.append(quelle);
}

function absatz(text) {
  return text.split(/\n{2,}/).map((p) => {
    const el = h("p");
    // **fett** erlauben, sonst reiner Text
    p.split(/(\*\*[^*]+\*\*)/).forEach((t) => el.append(t.startsWith("**") ? h("strong", {}, t.slice(2, -2)) : t));
    return el;
  });
}
function quellenListe(q) {
  return h("ul", { class: "quellen-liste" }, q.map((x) => h("li", {}, h("a", { href: x.url, target: "_blank", rel: "noopener" }, x.titel || x.url))));
}

async function erklaerung(hh, k) {
  const ids = [k.id];
  if (k.zeile) ids.push(`t:${k.zeile[1]}:${k.zeile[2]}`);
  for (const datei of [`erklaerungen/${hh.id}.json`, "erklaerungen/allgemein.json"]) {
    try {
      const e = await D.loadJSON(datei);
      for (const id of ids) if (e[id]) return e[id];
    } catch { /* noch keine Datei */ }
  }
  return null;
}

/** Werte eines Knotens über alle vorhandenen Jahre (Soll und Ist). */
async function zeitreihe(hh, teil, sicht, ea, id, einheit = "eur") {
  const out = { soll: [], ist: [] };
  const richtung = ea === "AE" ? "A" : ea;
  if (hh.zeitreihen && !id.startsWith("t:") && !id.startsWith("rest:")) {
    try {
      const zr = await D.loadJSON(hh.zeitreihen);
      for (const e of D.eintraege(hh, { teil })) {
        const s = zr[`${e.teil || "kern"}|${e.art}|${e.jahr}`];
        if (!s) continue;
        if (s[`${richtung}|root`] == null) continue;
        const v = s[`${richtung}|${id}`] || 0;
        out[e.art].push({ x: e.jahr, y: wertIn(v, s[`${richtung}|root`], hh, e.jahr, einheit) });
      }
      out.soll.sort((a, b) => a.x - b.x); out.ist.sort((a, b) => a.x - b.x);
      return out;
    } catch { /* weiter mit Einzeldateien */ }
  }
  await Promise.all(["soll", "ist"].map(async (art) => {
    for (const e of D.eintraege(hh, { teil, art })) {
      try {
        const ds = await D.dataset(e);
        if (!D.sichtVerfuegbar(ds, sicht)) continue;
        const b = D.buildTree(ds, sicht, richtung, PL);
        const k = id === "root" ? b : D.findeKnoten(b, id);
        out[art].push({ x: e.jahr, y: wertIn(k ? k.wert : 0, b.wert, hh, e.jahr, einheit) });
      } catch { /* Datei fehlt */ }
    }
    out[art].sort((a, b) => a.x - b.x);
  }));
  return out;
}

function verlaufTip(x, werte, ev) {
  if (x == null) return zeigeTip(null);
  const zeilen = [h("div", { class: "tip-name" }, String(x))];
  for (const w of werte) {
    if (w.y == null) continue;
    const key = h("span", { class: "tip-key" + (w.gestrichelt ? " strich" : "") });
    key.style.setProperty("--c", w.farbe);
    zeilen.push(h("div", { class: "tip-zeile" }, key, h("strong", {}, S.e === "eur" || !S.e ? F.euro(w.y) : F.fmtEinheit(w.y, S.e)), " ", w.name));
  }
  zeigeTip(zeilen, ev);
}

// ---------- „Beides“: Einnahmen und Ausgaben übereinander ----------
function renderBeides(root, ds, hh) {
  inHash();
  const sicht = ["art", "ressort", "aufgabe"].find((x) => D.sichtVerfuegbar(ds, x));
  const e = D.buildTree(ds, sicht, "E", PL);
  const a = D.buildTree(ds, sicht, "A", PL);
  if (!e.kinder.length || !a.kinder.length) { root.append(h("p", { class: "hinweis" }, `Für diese Zahlen enthält die Quelle nur ${a.kinder.length ? wort("A", hh) : wort("E", hh)}. Bitte die Richtung einzeln wählen.`)); return; }
  const posSumme = (b) => b.kinder.reduce((x, k) => x + Math.max(0, k.wert), 0);
  const skala = Math.max(posSumme(e), posSumme(a));
  const karte = h("section", { class: "karte" });
  karte.append(h("div", { class: "karte-kopf" }, h("h2", {}, "Woher das Geld kommt und wohin es geht"), h("button", { class: "knopf", onclick: () => bildBeides(ds, hh, e, a) }, "Bild teilen")));
  const text = (v) => wertText(v, null, hh, ds.meta.jahr, true, S.e === "pct" ? "eur" : S.e);
  // Einnahmen in Orange-, Ausgaben in Blautönen (dunkel = größter Teil); die Legende nennt jeden Teil
  const ORANGE = ["var(--o1)", "var(--o2)", "var(--o3)", "var(--o4)", "var(--o5)"];
  const BLAU = ["var(--b1)", "var(--b2)", "var(--b3)", "var(--b4)", "var(--b5)"];
  const teile = (b, ramp) => b.kinder.filter((k) => k.wert > 0).map((k, i) => ({ name: anzeigeName(k), wert: k.wert, id: k.id, farbe: ramp[i] || ramp[4], dunkel: i >= 2 }));
  const hover = (t, ev, anteil, anker) => t ? zeigeTip(tipZeilen(F.euro(t.wert), t.name, `${F.prozent(anteil)} des Ganzen`), ev, anker) : zeigeTip(null);
  segmentbalken(karte, teile(e, ORANGE), { skala, text, titel: `${wort("E", hh)}: ${F.euro(e.wert)}`, onHover: hover, onClick: (t) => { if (t.id) { S.r = "E"; S.s = sicht; S.p = [t.id]; navigiere("karte"); } } });
  segmentbalken(karte, teile(a, BLAU), { skala, text, titel: `${wort("A", hh)}: ${F.euro(a.wert)}`, onHover: hover, onClick: (t) => { if (t.id) { S.r = "A"; S.s = sicht; S.p = [t.id]; navigiere("karte"); } } });
  const saldo = e.wert - a.wert;
  const kredite = sicht === "art" && hh.art !== "kommune" ? e.kinder.find((k) => k.code === "3") : null;
  karte.append(h("p", { class: "hinweis" },
    Math.abs(saldo) < 1e6 ? "Einnahmen und Ausgaben sind im Haushaltsplan gleich hoch: Was an Steuern und anderen Einnahmen fehlt, wird über Kredite und Rücklagen gedeckt." : `${saldo < 0 ? "Fehlbetrag" : "Überschuss"}: ${F.euro(Math.abs(saldo))}.`,
    kredite ? ` Kredite, Rücklagen und Investitionszuschüsse machen zusammen ${F.euro(kredite.wert)} aus.` : ""));
  karte.append(h("p", { class: "hinweis" }, "Tippe auf einen Abschnitt, um ihn im Detail zu öffnen. Beide Balken haben denselben Maßstab."));
  root.append(karte);
  if (scrollZiel) { scrollZiel = null; requestAnimationFrame(() => karte.scrollIntoView({ behavior: "smooth", block: "start" })); }
}

// ---------- Bild teilen ----------
async function bildTeilen(ds, hh, knoten, gesamt) {
  try {
    const titel = `${hh.name}: ${knoten.id === "root" ? (S.r === "E" ? "Einnahmen" : "Ausgaben") : knoten.name} ${ds.meta.jahr}`;
    const untertitel = `${ART_TEXT[ds.meta.art]} · ${F.euro(knoten.wert)}` + (S.e !== "eur" ? ` · Werte: ${EINHEITEN[S.e]}` : "");
    const W = 1500;
    let svg;
    if (S.v === "kacheln") {
      svg = offscreenSvg((box) => renderTreemap(box, knoten, { breite: W, hoehe: 900, wertText: (k) => wertText(k.wert, gesamt, hh, ds.meta.jahr, true), onOpen() {} }), W, 900);
    } else {
      svg = offscreenSvg((box) => balkenSvg(box, knoten.kinder.slice(0, 25).map((k) => ({ name: k.name, wert: wertIn(k.wert, gesamt, hh, ds.meta.jahr), text: wertText(k.wert, gesamt, hh, ds.meta.jahr) })), W), W);
    }
    const blob = await alsPng({ titel, untertitel, quelle: quelleText(ds) + (knoten.zeile ? `, Kapitel ${D.kapLesbar(knoten.zeile[1])}` : ""), svg });
    await teilen(blob, `haushalt-${hh.id}-${ds.meta.jahr}.png`);
  } catch (e) { meldung(e.message); }
}
async function bildBeides(ds, hh, e, a) {
  try {
    const W = 1500;
    const svg = offscreenSvg((box) => balkenSvg(box, [
      ...e.kinder.slice(0, 6).map((k) => ({ name: "Einnahmen: " + k.name, wert: k.wert, text: F.euro(k.wert), farbe: "#f47230" })),
      ...a.kinder.slice(0, 8).map((k) => ({ name: "Ausgaben: " + k.name, wert: k.wert, text: F.euro(k.wert), farbe: "#257de0" })),
    ], W), W);
    const blob = await alsPng({ titel: `${hh.name} ${ds.meta.jahr}: Einnahmen und Ausgaben`, untertitel: `${ART_TEXT[ds.meta.art]} · Einnahmen ${F.euro(e.wert)} · Ausgaben ${F.euro(a.wert)}`, quelle: quelleText(ds), svg });
    await teilen(blob, `haushalt-${hh.id}-${ds.meta.jahr}-einnahmen-ausgaben.png`);
  } catch (err) { meldung(err.message); }
}

// ---------- KI-Dialog ----------
function kontextText(k, gesamt, ds, hh) {
  const bz = bezugswerte(hh, ds.meta.jahr);
  const pfad = D.pfadVon(k).map((x) => x.name).join(" › ");
  const zeilen = [
    `Haushalt: ${hh.name}${S.t !== "kern" ? " – " + (hh.teile?.[S.t]?.name || S.t) : ""}`,
    `Jahr: ${ds.meta.jahr}, ${ART_TEXT[ds.meta.art]}, Status: ${STATUS_TEXT[ds.meta.status] || ds.meta.status || "unbekannt"}`,
    `Richtung: ${S.r === "E" ? "Einnahmen" : "Ausgaben"}, gegliedert nach ${SICHTEN[S.s]}`,
    `Posten: ${k.id === "root" ? "Gesamthaushalt" : pfad}`,
    k.zeile ? `Kapitel ${D.kapLesbar(k.zeile[1])}, Titel ${D.titelLesbar(k.zeile[2])}, Funktion ${k.zeile[4] || "–"}, Gruppe ${k.zeile[5] || "–"}` : null,
    `Betrag: ${F.euro(k.wert, { genau: true })} (${F.prozent((k.wert / gesamt) * 100)} des Gesamthaushalts von ${F.euro(gesamt)})`,
    bz.einwohner ? `Pro Kopf: ${F.proKopf(k.wert / bz.einwohner)}` : null,
    k.kinder.length ? "Größte Unterposten:\n" + k.kinder.slice(0, 12).map((c) => `- ${c.name}: ${F.euro(c.wert)}`).join("\n") : null,
    `Quelle: ${(ds.meta.quellen || [])[0]?.titel || "–"} ${(ds.meta.quellen || [])[0]?.url || ""}, Datenstand ${F.datum(ds.meta.stand)}`,
  ];
  return zeilen.filter(Boolean).join("\n");
}

async function kiDialog(k, gesamt, ds, hh, erk) {
  const dlg = $("#ki-dialog");
  dlg.textContent = "";
  let kontext = kontextText(k, gesamt, ds, hh);
  const reihe = await zeitreihe(hh, S.t, S.s, S.r, k.id);
  const verlaufText = ["soll", "ist"].map((a) => reihe[a].length ? `${ART_TEXT[a]}: ` + reihe[a].map((p) => `${p.x}: ${F.euro(p.y)}`).join("; ") : null).filter(Boolean).join("\n");
  if (verlaufText) kontext += "\nVerlauf:\n" + verlaufText;
  let verlauf = [];
  const log = h("div", { class: "ki-log", "aria-live": "polite" });
  const eingabe = h("textarea", { rows: 2, placeholder: "Eigene Frage stellen …", "aria-label": "Frage an die KI" });
  const senden = h("button", { class: "knopf haupt", type: "submit" }, "Fragen");
  const kosten = h("p", { class: "ki-kosten" });
  const zeigKosten = () => { kosten.textContent = `Heute ausgegeben: ${KI.kostenHeute().toFixed(2).replace(".", ",")} $ von ${(+settings.get("kiTageslimit")).toFixed(2).replace(".", ",")} $ Tageslimit`; };
  zeigKosten();
  let laufend = null;
  const stelle = async (f) => {
    if (!f.trim() || laufend) return;
    log.append(h("div", { class: "ki-frage" }, f));
    const antwort = h("div", { class: "ki-antwort" });
    const textEl = h("div", { class: "ki-text" }, "…");
    antwort.append(textEl);
    log.append(antwort);
    log.scrollTop = log.scrollHeight;
    laufend = new AbortController();
    senden.disabled = true;
    let roh = "";
    try {
      const r = await KI.frage({ verlauf, kontext, frage: f, signal: laufend.signal, onText: (t) => { roh += t; textEl.textContent = roh; log.scrollTop = log.scrollHeight; } });
      verlauf = r.verlauf;
      textEl.replaceChildren(...absatz(r.text));
      if (r.quellen.length) antwort.append(h("p", { class: "ki-hinweis" }, "Quellen der KI:"), quellenListe(r.quellen));
      antwort.append(h("p", { class: "ki-hinweis" }, `KI-Antwort (Claude), kann Fehler enthalten. Kosten dieser Antwort etwa ${r.usd.toFixed(3).replace(".", ",")} $.`));
    } catch (e) {
      textEl.textContent = e.name === "AbortError" ? "Abgebrochen." : (e instanceof KI.KiNichtVerfuegbar ? e.message : "Fehler: " + (e.message || e));
      textEl.classList.add("fehler");
    } finally {
      laufend = null;
      senden.disabled = false;
      zeigKosten();
    }
  };
  const vorschlaege = ["Was wird damit konkret bezahlt?", "Warum hat sich der Betrag verändert?", "Wie viel ist das im Vergleich zu anderen großen Posten?"];
  dlg.append(...[
    h("div", { class: "ki-kopf" }, h("div", {}, h("p", { class: "ki-ober" }, "KI fragen"), h("h2", {}, k.id === "root" ? `${hh.name} ${ds.meta.jahr}` : anzeigeName(k))), h("button", { class: "x", "aria-label": "Schließen", onclick: () => { laufend?.abort(); dlg.close(); } }, "×")),
    erk ? h("details", { class: "ki-vorab" }, h("summary", {}, "Vorab geschriebene Erklärung"), ...absatz(erk.text)) : null,
    !settings.get("apiKey") ? h("p", { class: "hinweis" }, "Für Live-Antworten brauchst du einen eigenen API-Schlüssel von Anthropic. Du trägst ihn unter Einstellungen ein. Ohne Schlüssel siehst du nur die vorab geschriebenen Erklärungen.") : null,
    h("div", { class: "ki-vorschlaege" }, vorschlaege.map((v) => h("button", { class: "chip-knopf", onclick: () => stelle(v) }, v))),
    log,
    h("form", { class: "ki-form", onsubmit: (e) => { e.preventDefault(); const f = eingabe.value; eingabe.value = ""; stelle(f); } }, eingabe, senden),
    kosten,
    h("details", { class: "ki-kontext" }, h("summary", {}, "Welche Daten bekommt die KI?"), h("pre", {}, kontext)),
  ].filter(Boolean));
  dlg.showModal();
}

// ---------- Ansicht „Verlauf“ ----------
async function renderVerlauf() {
  normalisieren();
  const hh = haushalt();
  const root = app();
  root.textContent = "";
  const z = h("div", { class: "filter" });
  z.append(auswahl("Haushalt", S.h, sichtbar().map((x) => [x.id, x.name]), (v) => { S.h = v; S.p = []; S.t = "kern"; navigiere(); }));
  const tl = teile(hh);
  if (tl.length > 1) z.append(auswahl("Bereich", S.t, tl.map((t) => [t.id, t.id === "kern" ? "Normaler Haushalt" : "Sondertöpfe (Sondervermögen)"]), (v) => { S.t = v; S.p = []; navigiere(); }, INFO.bereich));
  const einh = Object.entries(EINHEITEN).filter(([k]) => k !== "pct" && (k !== "kopf" || hh.einwohner) && (k !== "bip" || hh.bip));
  if (S.e === "pct") S.e = "eur";
  z.append(auswahl("Einheit", S.e, einh, (v) => { S.e = v; navigiere(); }, INFO.einheit));
  root.append(h("div", { class: "filterleiste" }, z));
  inHash();
  const karte = h("section", { class: "karte" });
  root.append(karte);
  const fokusName = S.p.length ? (await nameFuerPfad(hh)) : null;
  karte.append(h("div", { class: "karte-kopf" }, h("h2", {}, `${hh.name}: ${fokusName ? fokusName : hh.art === "kommune" ? "Aufwendungen, Erträge und Steuern" : "Ausgaben, Steuern und Kredite"} im Zeitverlauf`)));
  const diag = h("div", { class: "diagramm" });
  karte.append(diag);
  const id = S.p.length ? S.p[S.p.length - 1] : "root";
  // Gesamtansicht: Ausgaben, Steuern und Kredite. (Einnahmen insgesamt = Ausgaben, weil Kredite als Einnahme zählen.)
  const aktDs = await aktuellerDatensatz();
  const hatArt = aktDs && D.sichtVerfuegbar(aktDs, "art");
  const grundSicht = aktDs && D.sichtVerfuegbar(aktDs, S.s) ? S.s : ["aufgabe", "ressort", "art"].find((x) => aktDs && D.sichtVerfuegbar(aktDs, x));
  const reihenDef = S.p.length
    ? [{ r: S.r === "AE" ? "A" : S.r, sicht: S.s, id, name: fokusName }]
    : hh.art === "kommune"
      ? [{ r: "A", sicht: "art", id: "root", name: "Aufwendungen" }, { r: "E", sicht: "art", id: "root", name: "Erträge" }, { r: "E", sicht: "art", id: "g3:101", name: "Steuern" }]
      : hatArt
        ? [{ r: "A", sicht: grundSicht, id: "root", name: "Ausgaben" }, { r: "E", sicht: "art", id: "g1:0", name: "Steuern und Abgaben" }, { r: "E", sicht: "art", id: "g2:32", name: "Kredite (Kreditmarkt)" }]
        : [{ r: "A", sicht: grundSicht, id: "root", name: "Ausgaben" }, { r: "E", sicht: grundSicht, id: "root", name: "Einnahmen" }];
  const serien = [];
  const tabZeilen = new Map();
  for (const [i, def] of reihenDef.entries()) {
    const r = def.r;
    const reihe = await zeitreihe(hh, S.t, def.sicht, r, def.id, S.e === "pct" ? "eur" : S.e);
    const name = def.name;
    const farbe = SERIEN[i];
    if (reihe.ist.length) serien.push({ name: `${name}: tatsächlich`, farbe, punkte: reihe.ist });
    if (reihe.soll.length) serien.push({ name: `${name}: Plan`, farbe, gestrichelt: true, punkte: reihe.soll });
    for (const art of ["soll", "ist"]) for (const p of reihe[art]) {
      const zz = tabZeilen.get(p.x) || {};
      zz[`${name} ${art}`] = p.y;
      tabZeilen.set(p.x, zz);
    }
  }
  const fmt = (v) => (S.e === "eur" ? F.euroKurz(v) : F.fmtEinheit(v, S.e));
  const zeichne = () => linien(diag, serien, { breite: diag.clientWidth || 600, hoehe: 340, yFormat: fmt, tooltip: verlaufTip, titel: "Zeitverlauf" });
  requestAnimationFrame(zeichne);
  beiGroesse(diag, zeichne);
  karte.append(h("p", { class: "hinweis" }, "Durchgezogen: tatsächlich ausgegeben. Gestrichelt: Plan. Die tatsächlichen Zahlen eines Jahres gibt es erst einige Monate nach Jahresende."
    + (S.p.length ? "" : hh.art === "kommune" ? " Liegen die Aufwendungen über den Erträgen, hat die Stadt ein Defizit, das sie aus Rücklagen oder Krediten decken muss." : hatArt ? " Einnahmen insgesamt sind immer so hoch wie die Ausgaben, weil Kredite und Rücklagen als Einnahme zählen. Deshalb sind hier Steuern und Kredite einzeln gezeigt." : "")
    + (S.e === "eur" ? " Beträge sind nicht um die Inflation bereinigt." : "")));
  const spalten = [...new Set([...tabZeilen.values()].flatMap((o) => Object.keys(o)))].sort();
  const tab = h("details", { class: "tabelle-wrap" }, h("summary", {}, "Als Tabelle zeigen"));
  tabelle(tab, ["Jahr", ...spalten], [...tabZeilen].sort((a, b) => a[0] - b[0]).map(([j, o]) => [String(j), ...spalten.map((s) => (o[s] != null ? (S.e === "eur" ? F.euro(o[s]) : F.fmtEinheit(o[s], S.e)) : "–"))]));
  karte.append(tab);
  if (S.p.length) karte.append(h("button", { class: "knopf leise", onclick: () => { S.p = []; render(); } }, "Gesamthaushalt zeigen"));
  else karte.append(h("p", { class: "hinweis" }, "Tipp: Im Tab „Haushalt“ einen Bereich öffnen, dann zeigt dieser Tab dessen Verlauf."));
}

async function nameFuerPfad(hh) {
  const ds = await aktuellerDatensatz();
  if (!ds) return null;
  const b = D.buildTree(ds, S.s, S.r === "AE" ? "A" : S.r, PL);
  return D.knotenFuerPfad(b, S.p).knoten.name;
}

// ---------- Ansicht „Vergleich“ ----------
async function renderVergleich() {
  const root = app();
  root.textContent = "";
  const kandidaten = sichtbar().filter((x) => x.art === "land" || x.art === "bund");
  if (!S.vg) S.vg = kandidaten.filter((x) => x.art === "land").map((x) => x.id);
  if (S.e === "eur" || S.e === "pct") S.e = "kopf";
  const z = h("div", { class: "filter" });
  const chips = h("div", { class: "chips", role: "group", "aria-label": "Haushalte" });
  for (const x of kandidaten) {
    const an = S.vg.includes(x.id);
    chips.append(h("button", { class: "chip-knopf" + (an ? " an" : ""), "aria-pressed": an ? "true" : "false", onclick: () => { S.vg = an ? S.vg.filter((y) => y !== x.id) : [...S.vg, x.id]; navigiere(); } }, an ? "✓ " : "", x.name));
  }
  z.append(h("div", { class: "feld feld-breit" }, h("span", { class: "feld-name" }, "Welche Haushalte?"), chips));
  z.append(schalter("Zahlen", S.a, [["soll", "Plan"], ["ist", "Ausgegeben"]], (v) => { S.a = v; navigiere(); }, INFO.zahlen));
  z.append(auswahl("Einheit", S.e, [["kopf", "pro Kopf"], ["bip", "Anteil am BIP"], ["eur", "Euro"]], (v) => { S.e = v; navigiere(); }, INFO.einheit));
  root.append(h("div", { class: "filterleiste" }, z));
  inHash();
  const gewaehlt = kandidaten.filter((x) => S.vg.includes(x.id));
  const karte = h("section", { class: "karte" });
  root.append(karte);
  if (!gewaehlt.length) { karte.append(h("p", { class: "leer" }, "Wähle oben mindestens einen Haushalt.")); return; }
  // gemeinsames Jahr: das neueste, das alle gewählten haben
  const jahrSets = gewaehlt.map((x) => new Set(D.eintraege(x, { teil: "kern", art: S.a }).map((d) => d.jahr)));
  const gemeinsam = [...jahrSets[0]].filter((j) => jahrSets.every((s) => s.has(j))).sort((a, b) => b - a);
  const jahr = gemeinsam.includes(S.j) ? S.j : gemeinsam[0];
  if (!jahr) { karte.append(h("p", { class: "leer" }, "Für diese Auswahl gibt es kein gemeinsames Jahr. Wähle weniger Haushalte oder die andere Zahlenart.")); return; }
  z.append(auswahl("Jahr", jahr, gemeinsam.map((j) => [j, j]), (v) => { S.j = +v; render(); }));
  karte.append(h("div", { class: "karte-kopf" }, h("div", {}, h("h2", {}, `Wofür wird das Geld ausgegeben? (${jahr})`),
    h("p", { class: "karte-unter" }, S.e === "kopf" ? "Pro Kopf gerechnet, damit große und kleine Länder vergleichbar sind." : S.e === "bip" ? "Im Verhältnis zur Wirtschaftsleistung des jeweiligen Landes." : "Beträge in Euro. Pro Kopf ist für den Vergleich meist aussagekräftiger."))));
  const daten = await Promise.all(gewaehlt.map(async (x) => {
    const ds = await D.dataset(D.findEintrag(x, "kern", jahr, S.a));
    return { x, ds, baum: D.sichtVerfuegbar(ds, "aufgabe") ? D.buildTree(ds, "aufgabe", "A", PL) : null, gesamt: D.buildTree(ds, D.sichtVerfuegbar(ds, "aufgabe") ? "aufgabe" : "ressort", "A", PL).wert };
  }));
  const reihen = daten.map((d, i) => ({ name: d.x.name, kurz: KUERZEL[d.x.id] || d.x.name, farbe: SERIEN[i % 8] }));
  const codes = [...new Set(daten.flatMap((d) => (d.baum ? d.baum.kinder.map((k) => k.code) : [])))].sort();
  const zeilen = [{ name: "Gesamt", werte: daten.map((d, i) => ({ reihe: i, wert: wertIn(d.gesamt, d.gesamt, d.x, jahr), text: wertText(d.gesamt, d.gesamt, d.x, jahr) })) }];
  for (const c of codes) {
    zeilen.push({
      name: KURZ_F1[c] || PL.funktionen?.[c] || `Funktion ${c}`,
      werte: daten.map((d, i) => {
        const k = d.baum?.kinder.find((y) => y.code === c);
        return { reihe: i, wert: k ? wertIn(k.wert, d.gesamt, d.x, jahr) : 0, text: k ? wertText(k.wert, d.gesamt, d.x, jahr) : "–" };
      }),
    });
  }
  const diag = h("div", { class: "diagramm" });
  karte.append(diag);
  gruppenbalken(diag, zeilen, reihen);
  karte.append(h("p", { class: "hinweis" }, "Verglichen wird nach dem einheitlichen Funktionenplan, den Bund und Länder gleich verwenden. Vorsicht beim direkten Vergleich: Länder bezahlen zum Beispiel Lehrkräfte und Polizei, der Bund Rente und Verteidigung. Stadtstaaten wie Berlin erfüllen zugleich Aufgaben eines Landes und einer Gemeinde."));
  karte.append(h("p", { class: "quelle" }, "Quellen: " + daten.map((d) => `${d.x.name}: ${(d.ds.meta.quellen || [])[0]?.titel || "–"} (Stand ${F.datum(d.ds.meta.stand)})`).join(" · ")));
  karte.append(h("button", { class: "knopf", onclick: async () => {
    try {
      const items = zeilen.flatMap((zz) => zz.werte.map((w) => ({ name: `${zz.name} – ${reihen[w.reihe].name}`, wert: w.wert, text: w.text, farbe: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"][w.reihe % 8] }))).slice(0, 40);
      const svg = offscreenSvg((box) => balkenSvg(box, items, 1500), 1500);
      const blob = await alsPng({ titel: `Ausgaben nach Aufgaben ${jahr}`, untertitel: `${reihen.map((r) => r.name).join(", ")} · ${EINHEITEN[S.e]}`, quelle: "Quellen: " + daten.map((d) => `${d.x.name}: ${(d.ds.meta.quellen || [])[0]?.titel || "–"}`).join(" · "), svg });
      await teilen(blob, `vergleich-${jahr}.png`);
    } catch (e) { meldung(e.message); }
  } }, "Bild teilen"));
}

// ---------- Ansicht „Quellen“ ----------
function renderQuellen() {
  const root = app();
  root.textContent = "";
  const sek = h("section", { class: "karte text" });
  sek.append(h("h2", {}, "Woher die Zahlen kommen"));
  sek.append(h("p", {}, "Alle Beträge stammen aus amtlichen Veröffentlichungen der Finanzministerien und der Stadt Iserlohn. Zu jedem Haushalt stehen hier die Quellen und der Stand der Daten."));
  for (const x of sichtbar()) {
    const art = h("details", { class: "quelle-block" });
    art.append(h("summary", {}, h("strong", {}, x.name), h("span", { class: "quelle-kurz" }, ` · ${HERAUSGEBER[x.id] || ""}`)));
    if (x.beschreibung) art.append(h("p", {}, x.beschreibung));
    const tab = [];
    for (const d of (x.datensaetze || []).slice().sort((a, b) => b.jahr - a.jahr || a.art.localeCompare(b.art))) {
      tab.push([`${d.jahr} ${d.art === "soll" ? "Plan" : "Ausgegeben"}${d.teil && d.teil !== "kern" ? " · " + (x.teile?.[d.teil]?.name || d.teil) : ""}`, STATUS_TEXT[d.status] || d.status || "", F.datum(d.stand)]);
    }
    if (tab.length) { const w = h("div", { class: "tabelle-wrap" }); tabelle(w, ["Datensatz", "Status", "Datenstand"], tab); art.append(w); }
    if (x.quellen?.length) art.append(quellenListe(x.quellen));
    if (x.einwohnerQuelle) art.append(h("p", { class: "quelle" }, "Einwohner: " + x.einwohnerQuelle));
    if (x.bipQuelle) art.append(h("p", { class: "quelle" }, "Wirtschaftsleistung (BIP): " + x.bipQuelle));
    sek.append(art);
  }
  sek.append(h("h3", {}, "Aktualisieren"));
  sek.append(h("p", {}, `Die Daten werden einmal im Monat automatisch neu geladen. Zuletzt geprüft: ${F.datum(IDX.stand)}. Neue Jahrgänge von Bayern, Sachsen-Anhalt, Berlin und Iserlohn müssen einmal eingetragen werden; dafür Claude Bescheid geben.`));
  const status = h("p", { class: "hinweis" });
  sek.append(h("button", { class: "knopf haupt", onclick: async () => { status.textContent = "Starte …"; status.textContent = await aktualisieren(IDX); } }, "Daten jetzt aktualisieren"), status);
  const begriffe = h("section", { class: "karte text", id: "begriffe" });
  begriffe.append(h("h2", {}, "Begriffe erklärt"), h("dl", { class: "begriffe" },
    h("dt", {}, "Plan (Soll)"), h("dd", {}, "Die Beträge, die im Haushaltsplan stehen: so viel darf ausgegeben werden."),
    h("dt", {}, "Ausgegeben (Ist)"), h("dd", {}, "Was am Ende tatsächlich ausgegeben oder eingenommen wurde. Steht erst einige Monate nach Jahresende fest."),
    h("dt", {}, "Entwurf"), h("dd", {}, "Ein Haushaltsplan, den die Regierung vorgelegt, das Parlament aber noch nicht endgültig beschlossen hat."),
    h("dt", {}, "Wofür (Aufgaben)"), h("dd", {}, "Eine einheitliche Gliederung nach Aufgaben wie Bildung, Soziales oder Verteidigung. Bund und Länder verwenden sie gleich, deshalb lassen sich Haushalte damit vergleichen (amtlich: Funktionenplan)."),
    h("dt", {}, "Ministerien (Einzelpläne)"), h("dd", {}, "Der Teil des Haushalts, den ein Ministerium verwaltet. Darunter folgen Kapitel und Titel. Ein Titel ist die kleinste Einheit, zum Beispiel ein bestimmter Zuschuss."),
    h("dt", {}, "Kostenart"), h("dd", {}, "Wofür das Geld der Art nach fließt: Personal, Sachkosten, Zuschüsse, Bauten, Zinsen (amtlich: Gruppierungsplan)."),
    h("dt", {}, "Sondertöpfe (Sondervermögen)"), h("dd", {}, "Eigene Kassen neben dem normalen Haushalt, oft mit eigenem Kreditrahmen. Sie werden getrennt gezeigt, weil sonst Geld doppelt gezählt würde, das der normale Haushalt in sie überweist."),
    h("dt", {}, "Wirtschaftsleistung (BIP)"), h("dd", {}, "Der Wert aller Waren und Dienstleistungen, die in einem Jahr erwirtschaftet werden."),
    h("dt", {}, "Erträge und Aufwendungen"), h("dd", {}, "So heißen Einnahmen und Ausgaben bei Städten, die doppelt buchen wie ein Unternehmen.")));
  root.append(begriffe, sek);
  if (location.hash.includes("begriffe")) begriffe.scrollIntoView();
}

// ---------- Ansicht „Einstellungen“ ----------
function renderEinstellungen() {
  const root = app();
  root.textContent = "";
  const sek = h("section", { class: "karte text" });
  sek.append(h("h2", {}, "Einstellungen"));
  sek.append(h("p", {}, "Alles hier bleibt nur in diesem Browser auf diesem Gerät gespeichert."));
  sek.append(h("h3", {}, "KI-Erklärungen live"));
  const key = h("input", { type: "password", value: settings.get("apiKey") || "", placeholder: "sk-ant-…", autocomplete: "off", "aria-label": "API-Schlüssel" });
  sek.append(h("label", { class: "feld block" }, h("span", { class: "feld-name" }, "API-Schlüssel von Anthropic"), key));
  sek.append(auswahl("Modell", settings.get("kiModell"), Object.entries(KI.MODELLE).map(([k, v]) => [k, v.name]), (v) => settings.set("kiModell", v)));
  sek.append(auswahl("Gründlichkeit", settings.get("kiAufwand"), [["low", "schnell"], ["medium", "normal"], ["high", "gründlich"]], (v) => settings.set("kiAufwand", v)));
  const limit = h("input", { type: "number", min: "0.1", step: "0.1", value: settings.get("kiTageslimit"), "aria-label": "Tageslimit in Dollar" });
  sek.append(h("label", { class: "feld block" }, h("span", { class: "feld-name" }, "Tageslimit in $"), limit));
  sek.append(h("p", { class: "hinweis" }, `Heute verbraucht: ${KI.kostenHeute().toFixed(2).replace(".", ",")} $. Eine Erklärung kostet je nach Länge und Websuche etwa 2 bis 10 Cent.`));
  const ok = h("span", { class: "ok", role: "status" });
  sek.append(h("button", { class: "knopf haupt", onclick: () => { settings.set("apiKey", key.value.trim()); settings.set("kiTageslimit", Math.max(0.1, +limit.value || 1)); ok.textContent = "Gespeichert."; } }, "Speichern"), ok);
  sek.append(h("details", {}, h("summary", {}, "So bekommst du einen API-Schlüssel"), h("ol", {},
    h("li", {}, "Auf platform.claude.com ein Konto anlegen und Guthaben aufladen, zum Beispiel 5 $."),
    h("li", {}, "Unter Settings → Limits ein monatliches Ausgabenlimit setzen."),
    h("li", {}, "Unter API Keys einen Schlüssel erstellen und hier einfügen."))));
  sek.append(h("h3", {}, "Aktualisieren per Knopf"));
  const tok = h("input", { type: "password", value: settings.get("githubToken") || "", placeholder: "github_pat_…", autocomplete: "off", "aria-label": "GitHub-Token" });
  sek.append(h("label", { class: "feld block" }, h("span", { class: "feld-name" }, "GitHub-Zugangsschlüssel (optional)"), tok));
  sek.append(h("p", { class: "hinweis" }, "Mit diesem Schlüssel startet der Knopf „Daten jetzt aktualisieren“ die Aktualisierung direkt. Ohne ihn öffnet der Knopf die passende GitHub-Seite, dort tippst du auf „Run workflow“."));
  const ok2 = h("span", { class: "ok", role: "status" });
  sek.append(h("button", { class: "knopf", onclick: () => { settings.set("githubToken", tok.value.trim()); ok2.textContent = "Gespeichert."; } }, "Speichern"), ok2);
  sek.append(h("details", {}, h("summary", {}, "So bekommst du den GitHub-Schlüssel"), h("ol", {},
    h("li", {}, "github.com → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token."),
    h("li", {}, `Bei „Repository access“ nur „${IDX.repo || "haushalt-kompass"}“ auswählen.`),
    h("li", {}, "Bei „Permissions“ nur „Actions: Read and write“ setzen, Laufzeit zum Beispiel 1 Jahr."),
    h("li", {}, "Schlüssel kopieren und hier einfügen."))));
  root.append(sek);
}

// ---------- Allgemein ----------
function fehlerBox(e) {
  return h("div", { class: "fehlerbox", role: "alert" }, h("strong", {}, "Da ist etwas schiefgegangen. "), e.message || String(e));
}
function meldung(text) {
  const m = $("#meldung");
  m.textContent = text;
  m.hidden = false;
  clearTimeout(meldung.t);
  meldung.t = setTimeout(() => (m.hidden = true), 5000);
}

let renderNr = 0;
async function render() {
  const nr = ++renderNr;
  aufraeumen.forEach((f) => f());
  aufraeumen = [];
  zeigeTip(null);
  renderTabs();
  app().classList.add("laedt");
  try {
    if (S.tab === "verlauf") await renderVerlauf();
    else if (S.tab === "vergleich") await renderVergleich();
    else if (S.tab === "quellen") renderQuellen();
    else if (S.tab === "einstellungen") renderEinstellungen();
    else await renderHaushalt();
  } catch (e) {
    console.error(e);
    if (nr === renderNr) app().replaceChildren(fehlerBox(e));
  } finally {
    app().classList.remove("laedt");
    inHash();
  }
}

async function start() {
  ausHash();
  try {
    [IDX, PL] = await Promise.all([D.index(), D.plaene()]);
  } catch (e) {
    app().replaceChildren(fehlerBox(e));
    return;
  }
  $("#stand").textContent = `Daten geprüft am ${F.datum(IDX.stand)}`;
  $("#begriffe-link").addEventListener("click", (e) => { e.preventDefault(); S.tab = "quellen"; navigiere(); setTimeout(() => document.getElementById("begriffe")?.scrollIntoView({ behavior: "smooth" }), 100); });
  await render();
  window.addEventListener("popstate", () => { S.f = null; ausHash(); render(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { zeigeTip(null); document.querySelectorAll(".info-text").forEach((x) => (x.hidden = true)); } });
  document.addEventListener("click", (e) => { if (!e.target.closest(".info-wrap")) document.querySelectorAll(".info-text").forEach((x) => (x.hidden = true)); });
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
}
start();

export { legende };

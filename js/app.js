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

const SICHTEN = { aufgabe: "Aufgaben", ressort: "Ministerien", art: "Art" };
const EINHEITEN = { eur: "Euro", pct: "Prozent", kopf: "pro Kopf", bip: "Anteil am BIP" };
const ART_TEXT = { soll: "Plan (Soll)", ist: "Ausgegeben (Ist)" };
const STATUS_TEXT = { beschlossen: "beschlossen", entwurf: "Entwurf", vorlaeufig: "vorläufig", abgeschlossen: "abgeschlossen" };

// ---------- Zustand (steht auch in der Adresszeile, damit Links genau diese Ansicht öffnen) ----------
const S = { tab: "haushalt", h: "bund", t: "kern", j: null, a: "soll", r: "A", s: "aufgabe", e: "eur", p: [], v: "kacheln", vg: null };
function ausHash() {
  const q = new URLSearchParams(location.hash.slice(1));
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
  history.replaceState(null, "", "#" + q.toString());
}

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
  const tabs = [["haushalt", "Haushalt"], ["verlauf", "Verlauf"], ["vergleich", "Vergleich"], ["quellen", "Quellen"], ["einstellungen", "Einstellungen"]];
  for (const [id, name] of tabs) {
    nav.append(h("button", { class: "tab" + (S.tab === id ? " aktiv" : ""), "aria-current": S.tab === id ? "page" : null, onclick: () => { S.tab = id; render(); } }, name));
  }
}

// ---------- Filterzeile ----------
function auswahl(label, wert, optionen, onchange, extra = {}) {
  const sel = h("select", { "aria-label": label, onchange: (e) => onchange(e.target.value), ...extra });
  for (const [v, t] of optionen) sel.append(h("option", { value: v, selected: String(v) === String(wert) }, t));
  return h("label", { class: "feld" }, h("span", { class: "feld-name" }, label), sel);
}
function schalter(label, wert, optionen, onchange) {
  const g = h("div", { class: "schalter", role: "group", "aria-label": label });
  for (const [v, t] of optionen) g.append(h("button", { class: v === wert ? "an" : "", "aria-pressed": v === wert ? "true" : "false", onclick: () => onchange(v) }, t));
  return h("div", { class: "feld" }, h("span", { class: "feld-name" }, label), g);
}

function filterzeile(ds) {
  const hh = haushalt();
  const z = h("div", { class: "filter" });
  z.append(auswahl("Haushalt", S.h, sichtbar().map((x) => [x.id, x.name]), (v) => { S.h = v; S.p = []; S.t = "kern"; render(); }));
  const tl = teile(hh);
  if (tl.length > 1) z.append(auswahl("Bereich", S.t, tl.map((t) => [t.id, t.name]), (v) => { S.t = v; S.p = []; render(); }));
  const arten = ["soll", "ist"].filter((a) => jahre(hh, S.t, a).length);
  const alleJahre = [...new Set(arten.flatMap((a) => jahre(hh, S.t, a)))].sort((a, b) => b - a);
  z.append(auswahl("Jahr", S.j, alleJahre.map((j) => {
    const e = D.findEintrag(hh, S.t, j, S.a);
    return [j, j + (e?.status === "entwurf" ? " (Entwurf)" : "") + (!e ? " (nur " + (S.a === "soll" ? "Ist" : "Soll") + ")" : "")];
  }), (v) => { S.j = +v; if (!D.findEintrag(hh, S.t, S.j, S.a)) S.a = S.a === "soll" ? "ist" : "soll"; render(); }));
  if (arten.length) z.append(schalter("Zahlen", S.a, arten.map((a) => [a, ART_TEXT[a]]), (v) => { S.a = v; render(); }));
  z.append(schalter("Richtung", S.r, [["A", wort("A", hh)], ["E", wort("E", hh)], ["AE", "Beides"]], (v) => { S.r = v; S.p = []; render(); }));
  if (S.r !== "AE" && ds) {
    const sichten = Object.entries(SICHTEN).filter(([k]) => D.sichtVerfuegbar(ds, k)).map(([k, n]) => [k, k === "ressort" ? (ds.meta.ressortName || n) : n]);
    if (!sichten.some(([k]) => k === S.s)) S.s = sichten[0]?.[0] || "ressort";
    if (sichten.length > 1) z.append(schalter("Gliedern nach", S.s, sichten, (v) => { S.s = v; S.p = []; render(); }));
  }
  const einh = Object.entries(EINHEITEN).filter(([k]) => (k !== "kopf" || hh.einwohner) && (k !== "bip" || hh.bip));
  z.append(auswahl("Einheit", S.e, einh, (v) => { S.e = v; render(); }));
  return z;
}

// ---------- Ansicht „Haushalt“ ----------
async function renderHaushalt() {
  normalisieren();
  const hh = haushalt();
  const root = app();
  let ds;
  try { ds = await aktuellerDatensatz(); } catch (e) { root.replaceChildren(filterzeile(null), fehlerBox(e)); return; }
  root.textContent = "";
  root.append(filterzeile(ds));
  if (!ds) { root.append(h("p", { class: "leer" }, "Für diese Auswahl liegen noch keine Daten vor.")); return; }
  root.append(statuszeile(ds, hh));
  if (S.r === "AE") return renderBeides(root, ds, hh);

  const baum = D.buildTree(ds, S.s, S.r, PL);
  if (!baum.kinder.length) {
    root.append(h("p", { class: "hinweis" }, `Für diese Auswahl enthält die Quelle keine ${wort(S.r, hh)}. ${ds.meta.hinweis || ""}`));
    return;
  }
  const { knoten, pfad } = D.knotenFuerPfad(baum, S.p);
  S.p = pfad;
  inHash();
  const gesamt = baum.wert;

  root.append(heldenzahl(ds, hh, baum));
  root.append(suchfeld(ds));
  root.append(brotkrumen(baum, knoten));

  const layout = h("div", { class: "layout" });
  const karte = h("section", { class: "karte", "aria-label": "Diagramm" });
  const detail = h("aside", { class: "detail", "aria-label": "Details" });
  layout.append(karte, detail);
  root.append(layout);

  // Kopf der Karte
  const ansichtWahl = schalter("Darstellung", S.v, [["kacheln", "Kacheln"], ["liste", "Rangliste"], ["tabelle", "Tabelle"]], (v) => { S.v = v; render(); });
  const teilenKnopf = h("button", { class: "knopf", onclick: () => bildTeilen(ds, hh, knoten, gesamt) }, "Bild teilen");
  karte.append(h("div", { class: "karte-kopf" }, h("h2", {}, knoten.id === "root" ? `${wort(S.r, hh)} nach ${S.s === "ressort" && ds.meta.ressortName ? dativ(ds.meta.ressortName) : SICHTEN[S.s]}` : knoten.name), h("div", { class: "karte-knoepfe" }, ansichtWahl, teilenKnopf)));
  const flaeche = h("div", { class: "diagramm" + (S.r === "E" ? " ea-E" : "") });
  karte.append(flaeche);
  const zeichne = () => zeichneDiagramm(flaeche, knoten, gesamt, ds, hh);
  requestAnimationFrame(zeichne);
  beiGroesse(flaeche, zeichne);

  // Abzüge (negative Posten) sichtbar machen
  const neg = knoten.kinder.filter((k) => k.wert < 0);
  if (neg.length && S.v === "kacheln") {
    karte.append(h("p", { class: "hinweis" }, `Enthält ${neg.length === 1 ? "einen Abzugsposten" : neg.length + " Abzugsposten"} (zum Beispiel globale Minderausgaben) von zusammen ${F.euro(neg.reduce((s, k) => s + k.wert, 0))}. Sie stehen in der Rangliste.`));
  }
  renderDetail(detail, knoten, gesamt, ds, hh);
}

function statuszeile(ds, hh) {
  const m = ds.meta;
  const q = (m.quellen || [])[0];
  const status = m.status ? STATUS_TEXT[m.status] || m.status : "";
  return h("p", { class: "status" },
    h("span", { class: "chip " + (m.status || "") }, `${ART_TEXT[m.art] || m.art} ${m.jahr}${status ? " · " + status : ""}`),
    m.statusText ? " " + m.statusText + " · " : " ",
    "Datenstand ", F.datum(m.stand), " · ",
    q ? h("a", { href: q.url, target: "_blank", rel: "noopener" }, q.titel) : "Quelle fehlt",
    m.hinweis ? h("span", { class: "status-hinweis" }, m.hinweis) : null);
}

function heldenzahl(ds, hh, baum) {
  const bz = bezugswerte(hh, S.j);
  const wrap = h("div", { class: "held" });
  wrap.append(h("div", { class: "held-zahl" }, F.euro(baum.wert)));
  const zeilen = [];
  if (bz.einwohner) zeilen.push(`${F.proKopf(baum.wert / bz.einwohner)} pro Kopf`);
  if (bz.bip) zeilen.push(`${F.prozent((baum.wert / bz.bip) * 100)} der Wirtschaftsleistung`);
  wrap.append(h("div", { class: "held-sub" }, `${wort(S.r, hh)} ${ds.meta.jahr}, ${ART_TEXT[ds.meta.art]}` + (zeilen.length ? " · " + zeilen.join(" · ") : "")));
  vorjahr(ds, baum.id, baum).then((v) => { if (v) wrap.append(h("div", { class: "held-delta" }, v)); });
  return wrap;
}

/** Veränderung gegenüber dem Vorjahr (gleiche Zahlenart). */
async function vorjahr(ds, knotenId, knoten) {
  const hh = haushalt();
  const e = D.findEintrag(hh, S.t, ds.meta.jahr - 1, ds.meta.art);
  if (!e) return null;
  try {
    const vds = await D.dataset(e);
    const vb = D.buildTree(vds, S.s, S.r === "AE" ? "A" : S.r, PL);
    const vk = knotenId === "root" ? vb : D.findeKnoten(vb, knotenId);
    if (!vk || !vk.wert) return null;
    const d = ((knoten.wert - vk.wert) / Math.abs(vk.wert)) * 100;
    return `${F.delta(d)} (${ds.meta.jahr - 1}: ${F.euro(vk.wert)})`;
  } catch { return null; }
}

function suchfeld(ds) {
  const box = h("div", { class: "suche" });
  const ergebnis = h("ul", { class: "suche-liste", hidden: true });
  const input = h("input", { type: "search", placeholder: "Suchen, z. B. Bafög, Autobahn, Polizei …", "aria-label": "Im Haushalt suchen" });
  let timer;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const treffer = D.suche(ds, S.s, PL, input.value);
      ergebnis.textContent = "";
      ergebnis.hidden = !input.value.trim();
      if (!treffer.length && input.value.trim()) ergebnis.append(h("li", { class: "leer" }, "Nichts gefunden. Tipp: Amtliche Titel nutzen oft andere Wörter, zum Beispiel „Fernstraßen“ statt „Autobahn“. Die Suche gilt für das gewählte Jahr und den gewählten Bereich."));
      for (const t of treffer) {
        const pfad = D.pfadVon(t.knoten);
        ergebnis.append(h("li", {}, h("button", { onclick: () => { S.r = t.ea; S.p = pfad.map((k) => k.id); S.p = t.knoten.kinder.length ? S.p : S.p.slice(0, -1); S.fokus = t.knoten.id; render(); } },
          h("span", { class: "s-name" }, t.knoten.name),
          h("span", { class: "s-pfad" }, (t.ea === "E" ? "Einnahmen › " : "Ausgaben › ") + pfad.slice(0, -1).map((k) => k.name).join(" › ")),
          h("span", { class: "s-wert" }, F.euro(t.knoten.wert)))));
      }
    }, 150);
  });
  box.append(input, ergebnis);
  return box;
}

function brotkrumen(baum, knoten) {
  const nav = h("nav", { class: "krumen", "aria-label": "Pfad" });
  const pfad = D.pfadVon(knoten);
  const ebene = (p) => () => { S.p = p; render(); };
  nav.append(h("button", { onclick: ebene([]) }, `${haushalt().name}: ${wort(S.r)}`));
  pfad.forEach((k, i) => {
    nav.append(h("span", { class: "trenner", "aria-hidden": "true" }, "›"));
    nav.append(i === pfad.length - 1 ? h("span", { class: "hier", "aria-current": "page" }, k.name) : h("button", { onclick: ebene(pfad.slice(0, i + 1).map((x) => x.id)) }, k.name));
  });
  if (pfad.length) nav.append(h("button", { class: "knopf leise zurueck", onclick: ebene(pfad.slice(0, -1).map((x) => x.id)) }, "Eine Ebene zurück"));
  return nav;
}

function oeffne(k) {
  if (k.kinder.length) {
    // Ebenen mit nur einem Kind überspringen
    let z = k;
    const ids = [...S.p, z.id];
    while (z.kinder.length === 1 && z.kinder[0].kinder.length) { z = z.kinder[0]; ids.push(z.id); }
    S.p = ids;
    S.fokus = null;
  } else {
    S.fokus = k.id;
  }
  render();
}

function zeichneDiagramm(flaeche, knoten, gesamt, ds, hh) {
  const breite = flaeche.clientWidth || 600;
  const wt = (k) => wertText(k.wert, gesamt, hh, ds.meta.jahr, true);
  if (S.v === "kacheln") {
    const hoehe = Math.min(Math.max(320, breite * 0.62), Math.max(360, innerHeight * 0.62));
    renderTreemap(flaeche, knoten, {
      breite, hoehe, wertText: wt,
      onOpen: oeffne,
      onHover: (k, ev, anker) => {
        if (!k) return zeigeTip(null);
        const anteil = knoten.flaeche ? (k.flaeche / knoten.flaeche) * 100 : 0;
        zeigeTip(tipZeilen(F.euro(k.wert), k.name, `${F.prozent(anteil)} von „${knoten.id === "root" ? "allem" : knoten.name}“${k.kinder.length ? " · antippen zum Öffnen" : ""}`), ev, anker);
      },
    });
  } else if (S.v === "liste") {
    rangliste(flaeche, knoten.kinder.map((k) => ({
      id: k.id, name: k.name, wert: wertIn(k.wert, gesamt, hh, ds.meta.jahr), text: wertText(k.wert, gesamt, hh, ds.meta.jahr),
      sub: k.zeile ? `Kapitel ${D.kapLesbar(k.zeile[1])}, Titel ${D.titelLesbar(k.zeile[2])}` : `${F.prozent(knoten.wert ? (k.wert / knoten.wert) * 100 : 0)} von „${knoten.id === "root" ? "allem" : knoten.name}“`,
      klickbar: true, k,
    })), { onClick: (it) => oeffne(it.k), max: 40 });
  } else {
    flaeche.textContent = "";
    tabelle(flaeche, ["Posten", "Betrag", "Anteil", EINHEITEN[S.e] === "Euro" ? "" : EINHEITEN[S.e]].filter(Boolean), knoten.kinder.map((k) => [
      k.zeile ? `${k.name} (Kap. ${D.kapLesbar(k.zeile[1])}, Titel ${D.titelLesbar(k.zeile[2])})` : k.name,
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
  const fokus = S.fokus ? D.findeKnoten(knoten, S.fokus) : null;
  const k = fokus || knoten;
  const bz = bezugswerte(hh, ds.meta.jahr);
  box.textContent = "";
  box.append(h("h2", {}, k.id === "root" ? `${haushalt().name}: ${wort(S.r, hh)} ${ds.meta.jahr}` : k.name));
  if (k.zeile) box.append(h("p", { class: "titelnr" }, `Kapitel ${D.kapLesbar(k.zeile[1])} · Titel ${D.titelLesbar(k.zeile[2])}` + (k.zeile[4] ? ` · Funktion ${k.zeile[4]}` : "") + (k.zeile[5] ? ` · Gruppe ${k.zeile[5]}` : "")));
  const dl = h("dl", { class: "werte" });
  const zeile = (dt, dd) => dl.append(h("dt", {}, dt), h("dd", {}, dd));
  zeile("Betrag", F.euro(k.wert, { genau: k.wert < 1e7 }));
  if (k.id !== "root") zeile("Anteil am Gesamthaushalt", F.prozent((k.wert / gesamt) * 100));
  if (k.eltern && k.eltern.id !== "root") zeile(`Anteil an „${k.eltern.name}“`, F.prozent((k.wert / k.eltern.wert) * 100));
  if (bz.einwohner) zeile("Pro Kopf", F.proKopf(k.wert / bz.einwohner));
  if (bz.bip) zeile("Anteil am BIP", F.prozent((k.wert / bz.bip) * 100));
  const vj = h("dd", {}, "…");
  dl.append(h("dt", {}, "Vorjahr"), vj);
  box.append(dl);
  vorjahr(ds, k.id, k).then((v) => { vj.textContent = v ? "" : "keine Vorjahreszahl"; if (v) vj.append(...v.split(" (").map((t, i) => i ? h("span", { class: "klein" }, "(" + t) : h("div", {}, t))); });
  if (bz.einwohner && k.wert > 0) box.append(h("p", { class: "anschaulich" }, F.anschaulich(k.wert, bz.einwohner)));

  // kleiner Verlauf
  const mini = h("div", { class: "mini" });
  box.append(h("h3", {}, "Entwicklung"), mini);
  zeitreihe(hh, S.t, S.s, S.r, k.id).then((r) => {
    if (!r.soll.length && !r.ist.length) { mini.append(h("p", { class: "leer" }, "Noch keine weiteren Jahre geladen.")); return; }
    linien(mini, [
      r.ist.length ? { name: "Ausgegeben (Ist)", farbe: SERIEN[0], punkte: r.ist } : null,
      r.soll.length ? { name: "Plan (Soll)", farbe: SERIEN[0], gestrichelt: true, punkte: r.soll } : null,
    ].filter(Boolean), { breite: mini.clientWidth || 300, hoehe: 160, yFormat: F.euroKurz, tooltip: verlaufTip, titel: `Entwicklung ${k.name}` });
  });

  // Quelle
  const q = (ds.meta.quellen || [])[0];
  box.append(h("h3", {}, "Quelle"), h("p", { class: "quelle" },
    q ? h("a", { href: q.url, target: "_blank", rel: "noopener" }, q.titel) : "–",
    k.zeile ? `, Kapitel ${D.kapLesbar(k.zeile[1])}, Titel ${D.titelLesbar(k.zeile[2])}` : "",
    ` · Datenstand ${F.datum(ds.meta.stand)}` + (ds.meta.lizenz ? ` · Lizenz ${ds.meta.lizenz}` : "")));

  // Erklärung
  box.append(h("h3", {}, "Erklärung"));
  const erk = await erklaerung(hh, k);
  if (erk) {
    box.append(h("div", { class: "erklaerung" }, ...absatz(erk.text)), h("p", { class: "ki-hinweis" }, `Vorab von einer KI (Claude) geschrieben, Stand ${F.datum(erk.stand)}. Kann Fehler enthalten.`));
    if (erk.quellen?.length) box.append(quellenListe(erk.quellen));
  } else {
    box.append(h("p", { class: "leer" }, "Für diesen Posten gibt es noch keine vorab geschriebene Erklärung."));
  }
  box.append(h("button", { class: "knopf haupt", onclick: () => kiDialog(k, gesamt, ds, hh, erk) }, "KI fragen"));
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
  const skala = Math.max(e.flaeche, a.flaeche);
  const karte = h("section", { class: "karte" });
  karte.append(h("div", { class: "karte-kopf" }, h("h2", {}, "Woher das Geld kommt und wohin es geht"), h("button", { class: "knopf", onclick: () => bildBeides(ds, hh, e, a) }, "Bild teilen")));
  const text = (v) => wertText(v, null, hh, ds.meta.jahr, true, S.e === "pct" ? "eur" : S.e);
  // Farbe folgt dem Bereich: gleiche Codes in beiden Balken bekommen dieselbe Farbe
  const farbIdx = new Map();
  for (const k of [...e.kinder.slice(0, 5), ...a.kinder.slice(0, 5)]) if (!farbIdx.has(k.code) && farbIdx.size < 8) farbIdx.set(k.code, SERIEN[farbIdx.size]);
  const teile = (b) => b.kinder.map((k) => ({ name: k.name, wert: k.wert, id: k.id, farbe: farbIdx.get(k.code) }));
  const hover = (t, ev, anteil, anker) => t ? zeigeTip(tipZeilen(F.euro(t.wert), t.name, `${F.prozent(anteil)} des Ganzen`), ev, anker) : zeigeTip(null);
  segmentbalken(karte, teile(e), { skala, text, titel: `${wort("E", hh)}: ${F.euro(e.wert)}`, onHover: hover, onClick: (t) => { if (t.id) { S.r = "E"; S.s = sicht; S.p = [t.id]; render(); } } });
  segmentbalken(karte, teile(a), { skala, text, titel: `${wort("A", hh)}: ${F.euro(a.wert)}`, onHover: hover, onClick: (t) => { if (t.id) { S.r = "A"; S.s = sicht; S.p = [t.id]; render(); } } });
  const saldo = e.wert - a.wert;
  const kredite = sicht === "art" && hh.art !== "kommune" ? e.kinder.find((k) => k.code === "3") : null;
  karte.append(h("p", { class: "hinweis" },
    Math.abs(saldo) < 1e6 ? "Einnahmen und Ausgaben sind im Haushaltsplan gleich hoch: Was an Steuern und anderen Einnahmen fehlt, wird über Kredite und Rücklagen gedeckt." : `${saldo < 0 ? "Fehlbetrag" : "Überschuss"}: ${F.euro(Math.abs(saldo))}.`,
    kredite ? ` Schuldenaufnahmen und Rücklagenentnahmen (Hauptgruppe 3) machen ${F.euro(kredite.wert)} aus.` : ""));
  karte.append(h("p", { class: "hinweis" }, "Tippe auf einen Abschnitt, um ihn im Detail zu öffnen. Beide Balken haben denselben Maßstab."));
  root.append(karte);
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
    h("div", { class: "ki-kopf" }, h("h2", {}, `KI fragen: ${k.id === "root" ? hh.name + " " + ds.meta.jahr : k.name}`), h("button", { class: "knopf leise", onclick: () => { laufend?.abort(); dlg.close(); } }, "Schließen")),
    erk ? h("details", { class: "ki-vorab" }, h("summary", {}, "Vorab geschriebene Erklärung"), ...absatz(erk.text)) : null,
    !settings.get("apiKey") ? h("p", { class: "hinweis" }, "Für Live-Antworten brauchst du einen eigenen API-Schlüssel von Anthropic. Du trägst ihn unter Einstellungen ein. Ohne Schlüssel siehst du nur die vorab geschriebenen Erklärungen.") : null,
    h("div", { class: "ki-vorschlaege" }, vorschlaege.map((v) => h("button", { class: "knopf leise", onclick: () => stelle(v) }, v))),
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
  z.append(auswahl("Haushalt", S.h, sichtbar().map((x) => [x.id, x.name]), (v) => { S.h = v; S.p = []; S.t = "kern"; render(); }));
  const tl = teile(hh);
  if (tl.length > 1) z.append(auswahl("Bereich", S.t, tl.map((t) => [t.id, t.name]), (v) => { S.t = v; S.p = []; render(); }));
  const einh = Object.entries(EINHEITEN).filter(([k]) => k !== "pct" && (k !== "kopf" || hh.einwohner) && (k !== "bip" || hh.bip));
  if (S.e === "pct") S.e = "eur";
  z.append(auswahl("Einheit", S.e, einh, (v) => { S.e = v; render(); }));
  root.append(z);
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
    if (reihe.ist.length) serien.push({ name: `${name} (Ist)`, farbe, punkte: reihe.ist });
    if (reihe.soll.length) serien.push({ name: `${name} (Soll)`, farbe, gestrichelt: true, punkte: reihe.soll });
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
  karte.append(h("p", { class: "hinweis" }, "Durchgezogen: tatsächliche Zahlen (Ist). Gestrichelt: Plan (Soll). Die Ist-Zahlen eines Jahres gibt es erst einige Monate nach Jahresende."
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
    chips.append(h("button", { class: "chip-knopf" + (an ? " an" : ""), "aria-pressed": an ? "true" : "false", onclick: () => { S.vg = an ? S.vg.filter((y) => y !== x.id) : [...S.vg, x.id]; render(); } }, x.name));
  }
  z.append(h("div", { class: "feld" }, h("span", { class: "feld-name" }, "Haushalte"), chips));
  z.append(schalter("Zahlen", S.a, [["soll", ART_TEXT.soll], ["ist", ART_TEXT.ist]], (v) => { S.a = v; render(); }));
  z.append(auswahl("Einheit", S.e, [["kopf", "pro Kopf"], ["bip", "Anteil am BIP"], ["eur", "Euro"]], (v) => { S.e = v; render(); }));
  root.append(z);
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
  karte.append(h("div", { class: "karte-kopf" }, h("h2", {}, `Ausgaben nach Aufgaben ${jahr}, ${EINHEITEN[S.e]}`)));
  const daten = await Promise.all(gewaehlt.map(async (x) => {
    const ds = await D.dataset(D.findEintrag(x, "kern", jahr, S.a));
    return { x, ds, baum: D.sichtVerfuegbar(ds, "aufgabe") ? D.buildTree(ds, "aufgabe", "A", PL) : null, gesamt: D.buildTree(ds, D.sichtVerfuegbar(ds, "aufgabe") ? "aufgabe" : "ressort", "A", PL).wert };
  }));
  const reihen = daten.map((d, i) => ({ name: d.x.name, farbe: SERIEN[i % 8] }));
  const codes = [...new Set(daten.flatMap((d) => (d.baum ? d.baum.kinder.map((k) => k.code) : [])))].sort();
  const zeilen = [{ name: "Gesamt", werte: daten.map((d, i) => ({ reihe: i, wert: wertIn(d.gesamt, d.gesamt, d.x, jahr), text: wertText(d.gesamt, d.gesamt, d.x, jahr) })) }];
  for (const c of codes) {
    zeilen.push({
      name: PL.funktionen?.[c] || `Funktion ${c}`,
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
  sek.append(h("p", {}, "Alle Beträge stammen aus amtlichen Veröffentlichungen. Zu jedem Haushalt stehen hier die Quellen, der Stand der Daten und was jeweils enthalten ist."));
  for (const x of sichtbar()) {
    const art = h("article", { class: "quelle-block" });
    art.append(h("h3", {}, x.name));
    if (x.beschreibung) art.append(h("p", {}, x.beschreibung));
    const tab = [];
    for (const d of (x.datensaetze || []).slice().sort((a, b) => b.jahr - a.jahr || a.art.localeCompare(b.art))) {
      tab.push([`${d.jahr} ${ART_TEXT[d.art]}${d.teil && d.teil !== "kern" ? " · " + (x.teile?.[d.teil]?.name || d.teil) : ""}`, STATUS_TEXT[d.status] || d.status || "", F.datum(d.stand)]);
    }
    if (tab.length) tabelle(art, ["Datensatz", "Status", "Datenstand"], tab);
    if (x.quellen?.length) art.append(quellenListe(x.quellen));
    if (x.einwohnerQuelle) art.append(h("p", { class: "quelle" }, "Einwohner: " + x.einwohnerQuelle));
    if (x.bipQuelle) art.append(h("p", { class: "quelle" }, "Wirtschaftsleistung (BIP): " + x.bipQuelle));
    sek.append(art);
  }
  sek.append(h("h3", {}, "Aktualisieren"));
  sek.append(h("p", {}, `Die Bundesdaten werden einmal im Monat automatisch geprüft. Zuletzt geprüft: ${F.datum(IDX.stand)}. Bei Bayern, Sachsen-Anhalt, Berlin und Iserlohn erkennt die automatische Prüfung neue Jahrgänge noch nicht von selbst; dafür bitte Claude Bescheid geben.`));
  const status = h("p", { class: "hinweis" });
  sek.append(h("button", { class: "knopf haupt", onclick: async () => { status.textContent = "Starte …"; status.textContent = await aktualisieren(IDX); } }, "Daten jetzt aktualisieren"), status);
  sek.append(h("h3", {}, "Begriffe"));
  sek.append(h("dl", { class: "begriffe" },
    h("dt", {}, "Soll"), h("dd", {}, "Die Beträge, die im Haushaltsplan stehen: so viel darf ausgegeben werden."),
    h("dt", {}, "Ist"), h("dd", {}, "Was am Ende tatsächlich ausgegeben oder eingenommen wurde. Steht erst nach Jahresende fest."),
    h("dt", {}, "Einzelplan"), h("dd", {}, "Der Teil des Haushalts, der zu einem Ministerium oder Verfassungsorgan gehört."),
    h("dt", {}, "Kapitel und Titel"), h("dd", {}, "Die feineren Stufen. Ein Titel ist die kleinste Einheit, zum Beispiel ein bestimmter Zuschuss."),
    h("dt", {}, "Funktionenplan"), h("dd", {}, "Eine einheitliche Gliederung nach Aufgaben (Bildung, Soziales, Verteidigung …), die Bund und Länder gleich verwenden. Deshalb lassen sich Haushalte damit vergleichen."),
    h("dt", {}, "Gruppierungsplan"), h("dd", {}, "Gliederung nach der Art: Personal, Sachkosten, Zuschüsse, Investitionen, Zinsen."),
    h("dt", {}, "Sondervermögen"), h("dd", {}, "Eigene Töpfe neben dem normalen Haushalt, oft mit eigenem Kreditrahmen. Sie werden hier getrennt gezeigt, weil sonst Geld doppelt gezählt würde, das der Kernhaushalt in sie überweist.")));
  root.append(sek);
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
  sek.append(h("label", { class: "feld" }, h("span", { class: "feld-name" }, "Tageslimit in $"), limit));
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
  $("#stand").textContent = `Zuletzt geprüft ${F.datum(IDX.stand)}`;
  await render();
  window.addEventListener("hashchange", () => { ausHash(); render(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") zeigeTip(null); });
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
}
start();

export { legende };

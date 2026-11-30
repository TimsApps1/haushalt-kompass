// Balken, Linien und Segmentbalken. Schlicht, ohne Bibliothek.
// Gestaltungsregeln: dünne Marken, 4px runde Enden, 2px Lücken, Haarlinien-Raster,
// Legende ab zwei Reihen, Text nie in Datenfarbe, Werte auch ohne Tooltip lesbar (Tabelle).

const SVGNS = "http://www.w3.org/2000/svg";
function el(name, attrs = {}, parent) {
  const e = document.createElementNS(SVGNS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}
function h(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

/** Feste Reihenfarben (Slot-Reihenfolge, nie neu zuweisen). */
export const SERIEN = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s5)", "var(--s6)", "var(--s7)", "var(--s8)"];

/**
 * Rangliste: ein Balken pro Posten, größter zuerst, eine Farbe.
 * items: [{ id, name, wert, text, sub?, klickbar? }]
 */
export function rangliste(container, items, { onClick, onHover, max } = {}) {
  container.textContent = "";
  const list = h("ol", "rang");
  const pos = items.filter((i) => i.wert > 0);
  const top = Math.max(...pos.map((i) => i.wert), 1);
  const zeigen = max ? items.slice(0, max) : items;
  for (const it of zeigen) {
    const li = h("li", "rang-zeile" + (it.klickbar ? " klickbar" : "") + (it.wert < 0 ? " negativ" : "") + (it.aktiv ? " aktiv" : ""));
    const kopf = h("div", "rang-kopf");
    const wert = h("span", "rang-wert", it.text);
    if (it.anteil) wert.appendChild(h("span", "rang-anteil", it.anteil));
    kopf.append(h("span", "rang-name", it.name), wert);
    const spur = h("div", "rang-spur");
    const bar = h("div", "rang-balken");
    bar.style.width = it.wert > 0 ? Math.max(0.6, (it.wert / top) * 100) + "%" : "0";
    spur.appendChild(bar);
    li.append(kopf, spur);
    if (it.sub) li.appendChild(h("div", "rang-sub", it.sub));
    if (it.klickbar && onClick) {
      li.tabIndex = 0;
      li.setAttribute("role", "button");
      li.addEventListener("click", () => onClick(it));
      li.addEventListener("keydown", (e) => { if (e.key === "Enter") onClick(it); });
    }
    if (onHover) {
      li.addEventListener("pointerenter", (e) => onHover(it, e));
      li.addEventListener("pointerleave", () => onHover(null));
    }
    list.appendChild(li);
  }
  container.appendChild(list);
  if (max && items.length > max) {
    const mehr = h("button", "knopf leise mehr-zeigen", `Alle ${items.length} Posten zeigen`);
    mehr.addEventListener("click", () => rangliste(container, items, { onClick, onHover }));
    container.appendChild(mehr);
  }
}

/**
 * Liniendiagramm über Jahre. serien: [{ name, farbe, gestrichelt?, punkte: [{x: jahr, y}] }]
 * Fadenkreuz mit Tooltip über alle Reihen.
 */
export function linien(container, serien, { breite, hoehe = 260, yFormat, xFormat = String, tooltip, titel } = {}) {
  container.textContent = "";
  const W = Math.max(300, Math.round(breite));
  const H = hoehe;
  const m = { l: 64, r: 16, t: 12, b: 28 };
  const alle = serien.flatMap((s) => s.punkte);
  if (!alle.length) { container.appendChild(h("p", "leer", "Keine Daten für den Verlauf.")); return; }
  const xs = [...new Set(alle.map((p) => p.x))].sort((a, b) => a - b);
  let yMax = Math.max(...alle.map((p) => p.y), 0);
  let yMin = Math.min(...alle.map((p) => p.y), 0);
  const ticks = schoeneTicks(yMin, yMax, 4);
  yMin = ticks[0]; yMax = ticks[ticks.length - 1];
  const sx = (x) => xs.length === 1 ? (m.l + W - m.r) / 2 : m.l + ((x - xs[0]) / (xs[xs.length - 1] - xs[0])) * (W - m.l - m.r);
  const sy = (y) => m.t + (1 - (y - yMin) / (yMax - yMin || 1)) * (H - m.t - m.b);
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: "linien", role: "img", "aria-label": titel || "Verlauf" });
  for (const t of ticks) {
    el("line", { x1: m.l, x2: W - m.r, y1: sy(t), y2: sy(t), class: t === 0 ? "achse" : "raster" }, svg);
    const tx = el("text", { x: m.l - 8, y: sy(t) + 4, "text-anchor": "end", class: "tick" }, svg);
    tx.textContent = yFormat ? yFormat(t) : t;
  }
  const schritt = Math.ceil(xs.length / Math.max(2, Math.floor((W - m.l - m.r) / 52)));
  xs.forEach((x, i) => {
    if (i % schritt && i !== xs.length - 1) return;
    const tx = el("text", { x: sx(x), y: H - 8, "text-anchor": "middle", class: "tick" }, svg);
    tx.textContent = xFormat(x);
  });
  for (const s of serien) {
    const pts = s.punkte.slice().sort((a, b) => a.x - b.x);
    if (!pts.length) continue;
    const d = pts.map((p, i) => `${i ? "L" : "M"}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join("");
    el("path", { d, class: "linie" + (s.gestrichelt ? " gestrichelt" : ""), stroke: s.farbe, fill: "none" }, svg);
    const last = pts[pts.length - 1];
    el("circle", { cx: sx(last.x), cy: sy(last.y), r: 4, fill: s.farbe, class: "punkt" }, svg);
    if (s.gestrichelt) pts.forEach((p) => el("circle", { cx: sx(p.x), cy: sy(p.y), r: 3, fill: "var(--surface)", stroke: s.farbe, "stroke-width": 2 }, svg));
  }
  const kreuz = el("line", { y1: m.t, y2: H - m.b, class: "kreuz", visibility: "hidden" }, svg);
  const hit = el("rect", { x: m.l, y: 0, width: W - m.l - m.r, height: H, fill: "transparent" }, svg);
  const nearest = (px) => xs.reduce((best, x) => (Math.abs(sx(x) - px) < Math.abs(sx(best) - px) ? x : best), xs[0]);
  const zeig = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    const x = nearest(px);
    kreuz.setAttribute("x1", sx(x)); kreuz.setAttribute("x2", sx(x));
    kreuz.setAttribute("visibility", "visible");
    tooltip?.(x, serien.map((s) => ({ name: s.name, farbe: s.farbe, gestrichelt: s.gestrichelt, y: s.punkte.find((p) => p.x === x)?.y })), ev);
  };
  hit.addEventListener("pointermove", zeig);
  hit.addEventListener("pointerdown", zeig);
  hit.addEventListener("pointerleave", () => { kreuz.setAttribute("visibility", "hidden"); tooltip?.(null); });
  container.appendChild(svg);
  if (serien.length > 1) container.appendChild(legende(serien.map((s) => ({ name: s.name, farbe: s.farbe, form: s.gestrichelt ? "strich" : "linie" }))));
}

export function legende(eintraege) {
  const l = h("div", "legende");
  for (const e of eintraege) {
    const it = h("span", "leg-eintrag");
    const sw = h("span", "leg-" + (e.form || "feld"));
    sw.style.setProperty("--c", e.farbe);
    it.append(sw, document.createTextNode(e.name));
    l.appendChild(it);
  }
  return l;
}

/** Saubere Achsenwerte. */
export function schoeneTicks(min, max, n = 4) {
  if (max === min) max = min + 1;
  const roh = (max - min) / n;
  const p = Math.pow(10, Math.floor(Math.log10(roh)));
  const f = roh / p;
  const s = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  const out = [];
  for (let v = Math.floor(min / s) * s; v <= max + s * 0.001; v += s) out.push(+v.toPrecision(12));
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + s);
  return out;
}

/**
 * Hoher Segmentbalken: ein Ganzes, in höchstens 6 Teile zerlegt; Rest wird „Sonstige“.
 * teile: [{ name, wert }], skala: Gesamtbreite entspricht diesem Wert (für zwei Balken im gleichen Maßstab).
 */
export function segmentbalken(container, teile, { skala, text, titel, onHover, onClick } = {}) {
  const pos = teile.filter((t) => t.wert > 0).sort((a, b) => b.wert - a.wert);
  let zeigen = pos;
  if (pos.length > 6) {
    const rest = pos.slice(5);
    zeigen = [...pos.slice(0, 5), { name: `Übrige (${rest.length})`, wert: rest.reduce((s, t) => s + t.wert, 0), sonstige: rest, farbe: "var(--rest)" }];
  }
  const summe = zeigen.reduce((s, t) => s + t.wert, 0);
  const wrap = h("figure", "segment-fig");
  if (titel) wrap.appendChild(h("figcaption", "segment-titel", titel));
  const bar = h("div", "segment");
  bar.style.width = ((summe / (skala || summe)) * 100).toFixed(2) + "%";
  zeigen.forEach((t, i) => {
    const s = h("div", "seg");
    s.style.flex = `${t.wert} 0 0`;
    const farbe = t.farbe || SERIEN[i];
    s.style.background = farbe;
    s.dataset.dunkel = t.dunkel || t.sonstige || farbe === SERIEN[3] || farbe === "var(--rest)" ? "1" : "";
    const anteil = (t.wert / summe) * 100;
    s.setAttribute("aria-label", `${t.name}: ${text(t.wert)} (${anteil.toFixed(1).replace(".", ",")} %)`);
    s.tabIndex = 0;
    const lbl = h("span", "seg-text", anteil >= 1 ? Math.round(anteil) + " %" : "");
    s.appendChild(lbl);
    if (onHover) {
      s.addEventListener("pointermove", (e) => onHover(t, e, anteil));
      s.addEventListener("pointerleave", () => onHover(null));
      s.addEventListener("focus", () => onHover(t, null, anteil, s));
    }
    if (onClick) s.addEventListener("click", () => onClick(t));
    bar.appendChild(s);
  });
  wrap.appendChild(bar);
  const leg = h("ul", "seg-legende");
  zeigen.forEach((t, i) => {
    const sw = h("span", "leg-feld");
    sw.style.setProperty("--c", t.farbe || SERIEN[i]);
    leg.appendChild(h("li", null)).append(sw, h("span", "seg-name", t.name), h("span", "seg-wert", text(t.wert)));
  });
  wrap.appendChild(leg);
  container.appendChild(wrap);
  // Beschriftung nur, wenn sie in den Block passt
  requestAnimationFrame(() => bar.querySelectorAll(".seg").forEach((s) => {
    const t = s.querySelector(".seg-text");
    if (t && t.scrollWidth + 10 > s.clientWidth) t.textContent = "";
  }));
  return wrap;
}

/**
 * Gruppierte waagerechte Balken für den Vergleich mehrerer Haushalte.
 * zeilen: [{ name, werte: [{ reihe, wert, text }] }], reihen: [{ name, farbe }]
 */
export function gruppenbalken(container, zeilen, reihen, { onHover } = {}) {
  container.textContent = "";
  const max = Math.max(1, ...zeilen.flatMap((z) => z.werte.map((w) => w.wert || 0)));
  const list = h("div", "gruppen");
  for (const z of zeilen) {
    const block = h("div", "gruppe");
    block.appendChild(h("div", "gruppe-name", z.name));
    for (const w of z.werte) {
      const r = reihen[w.reihe];
      const zeile = h("div", "gruppe-zeile");
      zeile.setAttribute("aria-label", `${r.name}: ${w.text}`);
      const spur = h("div", "rang-spur");
      const bar = h("div", "rang-balken");
      bar.style.width = w.wert > 0 ? Math.max(0.6, (w.wert / max) * 100) + "%" : "0";
      bar.style.background = r.farbe;
      spur.appendChild(bar);
      zeile.append(h("span", "gruppe-kurz", r.kurz || r.name), spur, h("span", "gruppe-wert", w.text));
      if (onHover) {
        zeile.addEventListener("pointerenter", (e) => onHover({ ...w, zeile: z.name, reihe: r.name }, e));
        zeile.addEventListener("pointerleave", () => onHover(null));
      }
      block.appendChild(zeile);
    }
    list.appendChild(block);
  }
  container.appendChild(legende(reihen.map((r) => ({ name: r.kurz && r.kurz !== r.name ? `${r.kurz} = ${r.name}` : r.name, farbe: r.farbe }))));
  container.appendChild(list);
}

/** Tabellenansicht (barrierefreie Entsprechung jedes Diagramms). */
export function tabelle(container, kopf, zeilen) {
  const t = h("table", "daten");
  const thead = h("thead");
  const tr = h("tr");
  kopf.forEach((k, i) => { const th = h("th", i ? "zahl" : "", k); tr.appendChild(th); });
  thead.appendChild(tr);
  const tb = h("tbody");
  for (const z of zeilen) {
    const r = h("tr");
    z.forEach((c, i) => r.appendChild(h("td", i ? "zahl" : "", c)));
    tb.appendChild(r);
  }
  t.append(thead, tb);
  container.appendChild(t);
  return t;
}

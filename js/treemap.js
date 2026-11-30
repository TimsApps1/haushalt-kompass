// Kacheldiagramm (Treemap): Fläche jeder Kachel = Anteil am Betrag.
// Zwei Ebenen: die Kinder als beschriftete Kacheln, deren eigene Unterteilung als feine Felder darin.
import { gefaltet } from "./data.js";

const SVGNS = "http://www.w3.org/2000/svg";
const GAP = 2;

/** Squarified-Layout (Bruls, Huizing, van Wijk 2000). items: [{flaeche}], gibt Rechtecke zurück. */
export function squarify(items, x, y, w, h) {
  const total = items.reduce((s, d) => s + d.flaeche, 0);
  const out = [];
  if (!total || w <= 0 || h <= 0) return out;
  const scale = (w * h) / total;
  const rest = items.map((d) => ({ d, a: d.flaeche * scale })).filter((r) => r.a > 0);
  let row = [];
  let cx = x, cy = y, cw = w, ch = h;
  const worst = (r, side) => {
    const s = r.reduce((t, e) => t + e.a, 0);
    let max = 0, min = Infinity;
    for (const e of r) { max = Math.max(max, e.a); min = Math.min(min, e.a); }
    return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min));
  };
  const layoutRow = (r) => {
    const s = r.reduce((t, e) => t + e.a, 0);
    if (cw >= ch) {
      const rw = s / ch;
      let yy = cy;
      for (const e of r) { const eh = e.a / rw; out.push({ d: e.d, x: cx, y: yy, w: rw, h: eh }); yy += eh; }
      cx += rw; cw -= rw;
    } else {
      const rh = s / cw;
      let xx = cx;
      for (const e of r) { const ew = e.a / rh; out.push({ d: e.d, x: xx, y: cy, w: ew, h: rh }); xx += ew; }
      cy += rh; ch -= rh;
    }
  };
  while (rest.length) {
    const side = Math.min(cw, ch);
    const next = rest[0];
    if (!row.length || worst([...row, next], side) <= worst(row, side)) {
      row.push(next);
      rest.shift();
    } else {
      layoutRow(row);
      row = [];
    }
  }
  if (row.length) layoutRow(row);
  return out;
}

let measureCtx;
function textBreite(t, px, weight = 400) {
  measureCtx = measureCtx || document.createElement("canvas").getContext("2d");
  measureCtx.font = `${weight} ${px}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  return measureCtx.measureText(t).width;
}

/** Bricht Text in höchstens maxZeilen Zeilen um, die in breite passen. Kürzt mit „…“. */
function umbrechen(text, breite, px, maxZeilen, weight) {
  const woerter = text.split(/\s+/);
  const zeilen = [];
  let z = "";
  for (let i = 0; i < woerter.length; i++) {
    const t = z ? z + " " + woerter[i] : woerter[i];
    if (textBreite(t, px, weight) <= breite) { z = t; continue; }
    if (z) zeilen.push(z);
    z = woerter[i];
    if (zeilen.length === maxZeilen) { z = ""; break; }
  }
  if (z && zeilen.length < maxZeilen) zeilen.push(z);
  const alles = zeilen.join(" ").length >= text.length;
  if (!zeilen.length) return [];
  if (!alles) {
    let last = zeilen[zeilen.length - 1];
    while (last.length > 1 && textBreite(last + "…", px, weight) > breite) last = last.slice(0, -1);
    zeilen[zeilen.length - 1] = last + "…";
  }
  // einzelnes zu langes Wort
  return zeilen.map((l) => {
    if (textBreite(l, px, weight) <= breite) return l;
    let s = l;
    while (s.length > 1 && textBreite(s + "…", px, weight) > breite) s = s.slice(0, -1);
    return s + "…";
  }).filter((l) => l !== "…");
}

function el(name, attrs = {}, parent) {
  const e = document.createElementNS(SVGNS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}

/**
 * Zeichnet die Kacheln für knoten in container.
 * opts: { breite, hoehe, wertText(k) → string, onOpen(k), onHover(k, ev|null), ausgewaehlt }
 */
export function renderTreemap(container, knoten, opts) {
  const W = Math.max(280, Math.round(opts.breite));
  const H = Math.max(220, Math.round(opts.hoehe));
  container.textContent = "";
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: "treemap", role: "list", "aria-label": `Aufteilung von ${knoten.name}` });
  container.appendChild(svg);
  const kinder = gefaltet(knoten);
  if (!kinder.length) {
    const t = el("text", { x: W / 2, y: H / 2, "text-anchor": "middle", class: "tm-leer" }, svg);
    t.textContent = knoten.kinder.length ? "Nur Abzugsposten – siehe Liste" : "Keine weitere Aufteilung vorhanden";
    return svg;
  }
  const rects = squarify(kinder, 0, 0, W, H);
  for (const r of rects) {
    const k = r.d;
    const x = r.x + GAP / 2, y = r.y + GAP / 2, w = Math.max(0, r.w - GAP), h = Math.max(0, r.h - GAP);
    if (w < 1 || h < 1) continue;
    const g = el("g", { class: "tm-kachel" + (k.synthetisch ? " tm-rest" : "") + (k.kinder.length ? " tm-offen" : ""), role: "listitem", tabindex: 0 }, svg);
    g.setAttribute("aria-label", `${k.name}: ${opts.wertText(k)}`);
    el("rect", { x, y, width: w, height: h, rx: 4, class: "tm-flaeche" }, g);
    // feine Unterteilung (zweite Ebene)
    const enkel = k.kinder.length > 1 ? gefaltet(k) : [];
    if (enkel.length > 1 && w > 40 && h > 40) {
      const sub = squarify(enkel, x, y, w, h);
      for (const s of sub) {
        if (s.w < 3 || s.h < 3) continue;
        el("rect", { x: s.x + 1, y: s.y + 1, width: Math.max(0, s.w - 2), height: Math.max(0, s.h - 2), rx: 2, class: "tm-sub" }, g);
      }
    }
    // Beschriftung: Name (bis 3 Zeilen) + Wert, nur wenn es passt
    const pad = 8;
    const px = w > 220 && h > 110 ? 15 : w > 110 && h > 60 ? 13 : 12;
    const innen = w - 2 * pad;
    if (innen > 34 && h > px * 2 + 10) {
      const maxZ = Math.max(1, Math.min(3, Math.floor((h - 2 * pad - px * 1.3) / (px * 1.25))));
      const zeilen = umbrechen(k.name, innen, px, maxZ, 600);
      const wert = opts.wertText(k);
      const passtWert = textBreite(wert, px - 1) <= innen;
      if (zeilen.length) {
        const plate = el("rect", { class: "tm-plate", x: x + pad - 4, y: y + pad - 3, rx: 3 }, g);
        const t = el("text", { x: x + pad, y: y + pad + px * 0.9, class: "tm-label" }, g);
        t.style.fontSize = px + "px";
        zeilen.forEach((z, i) => {
          const ts = el("tspan", { x: x + pad, dy: i ? px * 1.2 : 0, "font-weight": 600 }, t);
          ts.textContent = z;
        });
        if (passtWert) {
          const ts = el("tspan", { x: x + pad, dy: px * 1.3, class: "tm-wert" }, t);
          ts.style.fontSize = px - 1 + "px";
          ts.textContent = wert;
        }
        // halbtransparente Unterlage, damit die Schrift auf der Unterteilung lesbar bleibt
        try {
          const bb = t.getBBox();
          plate.setAttribute("width", bb.width + 8);
          plate.setAttribute("height", bb.height + 6);
          plate.setAttribute("y", bb.y - 3);
        } catch { plate.remove(); }
      }
    }
    const open = () => opts.onOpen(k);
    g.addEventListener("click", open);
    g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    g.addEventListener("pointermove", (e) => opts.onHover?.(k, e));
    g.addEventListener("pointerleave", () => opts.onHover?.(null));
    g.addEventListener("focus", () => opts.onHover?.(k, null, g));
    g.addEventListener("blur", () => opts.onHover?.(null));
  }
  return svg;
}

// Kacheldiagramm (Treemap): Fläche jeder Kachel = Anteil am Betrag.
// Zwei Ebenen: die Kinder als beschriftete Kacheln, deren eigene Unterteilung als feine Felder darin.
import { gefaltet } from "./data.js";

const SVGNS = "http://www.w3.org/2000/svg";
const GAP = 3;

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
  // Ein Wort, das allein nicht passt: lieber keine Beschriftung als Wortfetzen
  if (zeilen.some((l) => textBreite(l, px, weight) > breite)) return [];
  if (!alles) {
    // an der letzten Wortgrenze kürzen
    const worte = zeilen[zeilen.length - 1].split(" ");
    while (worte.length > 1 && textBreite(worte.join(" ") + " …", px, weight) > breite) worte.pop();
    if (textBreite(worte.join(" ") + " …", px, weight) > breite) return zeilen.length > 1 ? [...zeilen.slice(0, -2), zeilen[zeilen.length - 2] + " …"] : [];
    zeilen[zeilen.length - 1] = worte.join(" ").replace(/[,;:]$/, "") + " …";
  }
  return zeilen;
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
  // Vier Töne so verteilen, dass Nachbarn (gemeinsame Kante) verschieden sind
  const benachbart = (a, b) => {
    const ueberY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    const ueberX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    return ((Math.abs(a.x + a.w - b.x) < 1 || Math.abs(b.x + b.w - a.x) < 1) && ueberY > 1) ||
      ((Math.abs(a.y + a.h - b.y) < 1 || Math.abs(b.y + b.h - a.y) < 1) && ueberX > 1);
  };
  rects.forEach((r, i) => {
    const belegt = new Set(rects.slice(0, i).filter((q) => benachbart(q, r)).map((q) => q.ton));
    r.ton = [0, 1, 2, 3].find((t) => !belegt.has(t)) ?? i % 4;
  });
  for (const r of rects) {
    const k = r.d;
    const x = r.x + GAP / 2, y = r.y + GAP / 2, w = Math.max(0, r.w - GAP), h = Math.max(0, r.h - GAP);
    if (w < 1 || h < 1) continue;
    const g = el("g", { class: "tm-kachel" + (k.synthetisch ? " tm-rest" : "") + (k.kinder.length ? " tm-offen" : ""), role: "listitem", tabindex: 0 }, svg);
    if (!k.synthetisch) g.style.setProperty("--tf", `var(--ton-${r.ton})`);
    g.setAttribute("aria-label", `${opts.label ? opts.label(k) : k.name}: ${opts.wertText(k)}${k.kinder.length ? ", hat Unterpunkte" : ""}`);
    if (opts.ausgewaehlt && k.id === opts.ausgewaehlt) g.classList.add("tm-gewaehlt");
    el("rect", { x, y, width: w, height: h, rx: Math.min(6, w / 4, h / 4), class: "tm-flaeche" }, g);
    // feine Unterteilung (zweite Ebene)
    const enkel = k.kinder.length > 1 ? gefaltet(k) : [];
    let sub = [];
    if (enkel.length > 1 && w > 90 && h > 70) {
      sub = squarify(enkel, x, y, w, h);
      for (const s of sub) {
        if (s.w < 3 || s.h < 3) continue;
        el("rect", { x: s.x + 0.5, y: s.y + 0.5, width: Math.max(0, s.w - 1), height: Math.max(0, s.h - 1), class: "tm-sub" }, g);
      }
    }
    // Beschriftung: Name (bis 3 Zeilen) + Wert. Stufen: kleinere Schrift, dann erstes Wort, zuletzt nur der Wert.
    const pad = w < 90 || h < 60 ? 7 : 10;
    const name = opts.label ? opts.label(k) : k.name;
    const innen = w - 2 * pad;
    const wert = opts.wertText(k);
    const start = w > 220 && h > 110 ? 15 : w > 110 && h > 60 ? 13.5 : 12;
    let px = start, zeilen = [];
    if (innen > 30 && h > 22) {
      for (const groesse of [start, 12, 11, 10, 9].filter((v, i, a) => v <= start && a.indexOf(v) === i)) {
        px = groesse;
        if (h < px * 2 + 10) continue;
        const maxZ = Math.max(1, Math.min(3, Math.floor((h - 2 * pad - px * 1.3) / (px * 1.25))));
        zeilen = umbrechen(name, innen, px, maxZ, 600);
        if (zeilen.length) break;
      }
      if (!zeilen.length && h >= px * 2 + 10) {
        const erstes = name.split(" ")[0].replace(/[,;:]$/, "");
        const t = erstes + (erstes.length < name.length ? " …" : "");
        if (textBreite(t, px, 600) <= innen) zeilen = [t];
      }
      const passtWert = textBreite(wert, px - 1) <= innen;
      const t = el("text", { x: x + pad, y: y + pad + px * 0.9, class: "tm-label" }, g);
      t.style.fontSize = px + "px";
      zeilen.forEach((z, i) => {
        const ts = el("tspan", { x: x + pad, dy: i ? px * 1.2 : 0, "font-weight": 600 }, t);
        ts.textContent = z;
      });
      if (passtWert && (zeilen.length ? h >= pad * 2 + px * (zeilen.length * 1.2 + 1.1) : true)) {
        const ts = el("tspan", { x: x + pad, dy: zeilen.length ? px * 1.3 : 0, class: "tm-wert" }, t);
        ts.style.fontSize = px - 1 + "px";
        ts.textContent = wert;
      }
      if (!t.childNodes.length) t.remove();
      // Unterfelder in kleiner Schrift beschriften, wo Platz ist (nicht unter der Hauptbeschriftung)
      if (sub.length && opts.unterLabel !== false) {
        let box = null;
        try { if (t.isConnected) { const b = t.getBBox(); box = { x2: b.x + b.width + 6, y2: b.y + b.height + 4 }; } } catch { /* ohne Maß */ }
        if (!box && t.isConnected === false) box = null;
        for (const sf of sub) {
          // liegt das Unterfeld unter der Hauptbeschriftung, beginnt die kleine Schrift darunter
          const versatz = box && sf.x < box.x2 && sf.y < box.y2 ? Math.max(0, box.y2 - sf.y + 2) : 0;
          const sw = sf.w - 8, sh = sf.h - 6 - versatz;
          if (sw < 56 || sh < 26 || sf.d.synthetisch) continue;
          const fs = sf.w > 140 && sf.h > 60 ? 11 : 10;
          const zl = umbrechen(opts.label ? opts.label(sf.d) : sf.d.name, sw, fs, Math.max(1, Math.min(3, Math.floor((sh - fs * 1.2) / (fs * 1.2)))), 500);
          if (!zl.length) continue;
          const st = el("text", { x: sf.x + 5, y: sf.y + versatz + 4 + fs, class: "tm-unter" }, g);
          st.style.fontSize = fs + "px";
          zl.forEach((z, i) => { const ts = el("tspan", { x: sf.x + 5, dy: i ? fs * 1.15 : 0 }, st); ts.textContent = z; });
          const wtxt = opts.wertText(sf.d);
          if (sh >= fs * 1.2 * (zl.length + 1) && textBreite(wtxt, fs - 1) <= sw) {
            const ts = el("tspan", { x: sf.x + 5, dy: fs * 1.2, class: "tm-unter-wert" }, st);
            ts.style.fontSize = fs - 1 + "px";
            ts.textContent = wtxt;
          }
        }
      }
    } else if (w >= 16 && h >= 70) {
      // schmale, hohe Kachel: Beschriftung senkrecht
      const pxs = Math.min(12, w - 6);
      let txt = name;
      const verfuegbar = h - 12;
      if (textBreite(txt, pxs, 600) > verfuegbar) {
        const worte = name.split(" ");
        while (worte.length > 1 && textBreite(worte.join(" ") + " …", pxs, 600) > verfuegbar) worte.pop();
        txt = worte.join(" ").replace(/[,;:]$/, "") + (worte.length < name.split(" ").length ? " …" : "");
      }
      if (textBreite(txt, pxs, 600) > verfuegbar) txt = opts.wertText(k); // sonst wenigstens der Betrag
      if (textBreite(txt, pxs, 600) <= verfuegbar) {
        const cx = x + w / 2 + pxs * 0.35, cy = y + h - 6;
        const t = el("text", { x: cx, y: cy, class: "tm-label", transform: `rotate(-90 ${cx} ${cy})`, "font-weight": 600 }, g);
        t.style.fontSize = pxs + "px";
        t.textContent = txt;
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

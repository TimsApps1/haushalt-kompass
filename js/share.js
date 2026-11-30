// „Bild teilen“: erzeugt aus der aktuellen Ansicht ein PNG mit Titel, Quelle und Datenstand.
// Diagramme werden dafür in fester Größe und immer im hellen Design neu gezeichnet.

const SVGNS = "http://www.w3.org/2000/svg";
const STIL_EIGENSCHAFTEN = ["fill", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "opacity", "fill-opacity", "font-size", "font-weight", "font-family", "visibility"];

/** Zeichnet mit zeichne(container, breite, hoehe) ein SVG in einen unsichtbaren, hellen Bereich. */
export function offscreenSvg(zeichne, breite, hoehe) {
  const box = document.createElement("div");
  box.className = "export-hell viz-root";
  Object.assign(box.style, { position: "fixed", left: "-10000px", top: "0", width: breite + "px" });
  document.body.appendChild(box);
  try {
    zeichne(box, breite, hoehe);
    const svg = box.querySelector("svg");
    if (!svg) throw new Error("Für diese Ansicht gibt es noch keinen Bildexport.");
    return inlineStile(svg);
  } finally {
    box.remove();
  }
}

function inlineStile(svg) {
  const klon = svg.cloneNode(true);
  const orig = [svg, ...svg.querySelectorAll("*")];
  const kopie = [klon, ...klon.querySelectorAll("*")];
  orig.forEach((o, i) => {
    const cs = getComputedStyle(o);
    const st = STIL_EIGENSCHAFTEN.map((p) => `${p}:${cs.getPropertyValue(p)}`).join(";");
    kopie[i].setAttribute("style", st);
    kopie[i].removeAttribute("class");
  });
  return klon;
}

function txt(parent, x, y, text, { size = 24, weight = 400, fill = "#191919", anchor = "start" } = {}) {
  const t = document.createElementNS(SVGNS, "text");
  t.setAttribute("x", x); t.setAttribute("y", y);
  t.setAttribute("style", `font: ${weight} ${size}px system-ui, -apple-system, 'Segoe UI', sans-serif; fill: ${fill}`);
  t.setAttribute("text-anchor", anchor);
  t.textContent = text;
  parent.appendChild(t);
  return t;
}

/** Fügt Kopf und Fußzeile um ein Diagramm-SVG und liefert ein PNG (Blob). */
export async function alsPng({ titel, untertitel, quelle, svg, breite = 1600 }) {
  const cw = +svg.getAttribute("width");
  const ch = +svg.getAttribute("height");
  const pad = 48;
  const kopf = untertitel ? 150 : 110;
  const fuss = 90;
  const W = breite;
  const H = kopf + ch + fuss;
  const root = document.createElementNS(SVGNS, "svg");
  root.setAttribute("xmlns", SVGNS);
  root.setAttribute("width", W); root.setAttribute("height", H);
  root.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const bg = document.createElementNS(SVGNS, "rect");
  bg.setAttribute("width", W); bg.setAttribute("height", H); bg.setAttribute("fill", "#ffffff");
  root.appendChild(bg);
  txt(root, pad, 64, titel, { size: 38, weight: 650 });
  if (untertitel) txt(root, pad, 108, untertitel, { size: 24, fill: "#666666" });
  const g = document.createElementNS(SVGNS, "g");
  g.setAttribute("transform", `translate(${(W - cw) / 2}, ${kopf})`);
  svg.removeAttribute("x"); svg.removeAttribute("y");
  g.appendChild(svg);
  root.appendChild(g);
  const lines = quelle.split("\n");
  lines.forEach((l, i) => txt(root, pad, kopf + ch + 40 + i * 28, l, { size: 19, fill: "#666666" }));
  txt(root, W - pad, kopf + ch + 40, "Haushalt-Kompass", { size: 19, weight: 600, fill: "#666666", anchor: "end" });

  const daten = new XMLSerializer().serializeToString(root);
  const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(daten);
  const img = new Image();
  await new Promise((ok, fail) => { img.onload = ok; img.onerror = () => fail(new Error("Bild konnte nicht erzeugt werden.")); img.src = url; });
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  canvas.getContext("2d").drawImage(img, 0, 0);
  return await new Promise((ok) => canvas.toBlob(ok, "image/png"));
}

/** Teilen (iPad/iPhone: Teilen-Menü) oder herunterladen (Rechner). */
export async function teilen(blob, dateiname) {
  const file = new File([blob], dateiname, { type: "image/png" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: dateiname.replace(/\.png$/, "") });
      return "geteilt";
    } catch (e) {
      if (e.name === "AbortError") return "abgebrochen";
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = dateiname;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  return "geladen";
}

/** Einfache Balkenliste als SVG (für den Bildexport der Rangliste und des Vergleichs). */
export function balkenSvg(container, items, breite) {
  const zeile = 46, links = 0;
  const H = items.length * zeile + 10;
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("width", breite); svg.setAttribute("height", H);
  svg.setAttribute("viewBox", `0 0 ${breite} ${H}`);
  const max = Math.max(1, ...items.map((i) => i.wert));
  const nameW = Math.round(breite * 0.42);
  const barW = breite - nameW - 200;
  items.forEach((it, i) => {
    const y = i * zeile + 8;
    const t = document.createElementNS(SVGNS, "text");
    t.setAttribute("x", links); t.setAttribute("y", y + 22);
    t.setAttribute("class", "exp-name");
    let name = it.name;
    if (name.length > 52) name = name.slice(0, 50) + "…";
    t.textContent = name;
    svg.appendChild(t);
    const r = document.createElementNS(SVGNS, "rect");
    const w = it.wert > 0 ? Math.max(3, (it.wert / max) * barW) : 0;
    r.setAttribute("x", nameW); r.setAttribute("y", y + 6); r.setAttribute("width", w); r.setAttribute("height", 22); r.setAttribute("rx", 4);
    r.setAttribute("class", "exp-balken");
    if (it.farbe) r.setAttribute("style", `fill:${it.farbe}`);
    svg.appendChild(r);
    const v = document.createElementNS(SVGNS, "text");
    v.setAttribute("x", nameW + w + 10); v.setAttribute("y", y + 22);
    v.setAttribute("class", "exp-wert");
    v.textContent = it.text;
    svg.appendChild(v);
  });
  container.appendChild(svg);
}

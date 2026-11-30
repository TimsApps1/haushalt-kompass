// Zahlen- und Datumsformate (deutsch): 1.234,5 Mrd. €, 12,3 %, 2026-11-30 → 30.11.2026

const nf = (d) => new Intl.NumberFormat("de-DE", { maximumFractionDigits: d, minimumFractionDigits: d });

/** Euro-Betrag kompakt: 524,5 Mrd. € · 12,3 Mio. € · 45.000 € */
export function euro(v, { genau = false } = {}) {
  if (v == null || !isFinite(v)) return "–";
  const a = Math.abs(v);
  const s = v < 0 ? "−" : "";
  if (genau) return s + nf(0).format(a) + " €";
  if (a >= 1e9) return s + nf(a >= 1e11 ? 1 : a >= 1e10 ? 1 : 2).format(a / 1e9) + " Mrd. €";
  if (a >= 1e6) return s + nf(a >= 1e8 ? 0 : 1).format(a / 1e6) + " Mio. €";
  if (a >= 1e4) return s + nf(0).format(a / 1e3) + " Tsd. €";
  return s + nf(0).format(a) + " €";
}

/** Kurzform für Achsen und Kacheln: 524 Mrd. · 12 Mio. */
export function euroKurz(v) {
  if (v == null || !isFinite(v)) return "–";
  const a = Math.abs(v), s = v < 0 ? "−" : "";
  if (a >= 1e9) return s + nf(a >= 1e10 ? 0 : 1).format(a / 1e9) + " Mrd.";
  if (a >= 1e6) return s + nf(a >= 1e7 ? 0 : 1).format(a / 1e6) + " Mio.";
  if (a >= 1e3) return s + nf(0).format(a / 1e3) + " Tsd.";
  return s + nf(0).format(a);
}

export function prozent(v, d) {
  if (v == null || !isFinite(v)) return "–";
  if (d == null && v !== 0 && Math.abs(v) < 0.01) return (v < 0 ? "> −" : "< ") + "0,01 %";
  const dd = d ?? (Math.abs(v) >= 10 ? 1 : Math.abs(v) >= 1 ? 1 : 2);
  return nf(dd).format(v) + " %";
}

export function zahl(v, d = 0) {
  if (v == null || !isFinite(v)) return "–";
  return nf(d).format(v);
}

/** Pro-Kopf-Betrag: 6.290 € · 12,40 € */
export function proKopf(v) {
  if (v == null || !isFinite(v)) return "–";
  const a = Math.abs(v);
  return (v < 0 ? "−" : "") + nf(a >= 100 || a === 0 ? 0 : 2).format(a) + " €";
}

/** Veränderung mit Vorzeichen: +3,2 % · −1,0 % */
export function delta(v) {
  if (v == null || !isFinite(v)) return "–";
  const s = v > 0 ? "+" : v < 0 ? "−" : "±";
  return s + nf(1).format(Math.abs(v)) + " %";
}

export function datum(iso) {
  if (!iso) return "–";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

/** Wert in der gewählten Einheit (eur | pct | kopf | bip). */
export function inEinheit(wert, einheit, { gesamt, einwohner, bip }) {
  switch (einheit) {
    case "pct": return gesamt ? (wert / gesamt) * 100 : null;
    case "kopf": return einwohner ? wert / einwohner : null;
    case "bip": return bip ? (wert / bip) * 100 : null;
    default: return wert;
  }
}

export function fmtEinheit(v, einheit, kurz = false) {
  switch (einheit) {
    case "pct": return prozent(v);
    case "kopf": return proKopf(v);
    case "bip": return prozent(v, Math.abs(v) < 0.1 ? 3 : 2) + " BIP";
    default: return kurz ? euroKurz(v) : euro(v);
  }
}

/** Anschauliche Übersetzung eines Betrags. */
export function anschaulich(wert, einwohner) {
  if (!einwohner || !wert) return "";
  const k = wert / einwohner;
  const tag = wert / 365;
  const teile = [`${proKopf(k)} pro Einwohnerin und Einwohner im Jahr`];
  if (tag >= 1e6) teile.push(`${euro(tag)} pro Tag`);
  return teile.join(" · ");
}

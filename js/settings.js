// Einstellungen nur in diesem Browser. Funktioniert auch, wenn der Speicher gesperrt ist (dann nur bis zum Neuladen).
const PREFIX = "hk:";
const mem = new Map();
const DEFAULTS = { kiModell: "claude-opus-5-5", kiAufwand: "medium", kiTageslimit: 1 };

export const settings = {
  get(k) {
    try {
      const v = localStorage.getItem(PREFIX + k);
      if (v != null) return JSON.parse(v);
    } catch { /* gesperrt */ }
    return mem.has(k) ? mem.get(k) : DEFAULTS[k];
  },
  set(k, v) {
    mem.set(k, v);
    try {
      if (v == null || v === "") localStorage.removeItem(PREFIX + k);
      else localStorage.setItem(PREFIX + k, JSON.stringify(v));
    } catch { /* gesperrt */ }
  },
};

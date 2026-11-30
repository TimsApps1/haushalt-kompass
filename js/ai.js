// KI-Erklärungen mit Claude, direkt aus dem Browser (eigener API-Schlüssel).
// - Der Schlüssel liegt nur in diesem Browser (localStorage) und verlässt das Gerät nur Richtung api.anthropic.com.
// - Das offizielle SDK wird erst geladen, wenn jemand die KI wirklich benutzt (App bleibt offline nutzbar).
// - Websuche (web_search) ist an, damit Claude Gründe für Veränderungen mit Quellen belegen kann.
import { settings } from "./settings.js";

const SDK_URL = "https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.8.0/+esm";

// US-$ pro 1 Mio. Tokens (Stand 11/2026). Websuche zusätzlich ca. 0,01 $ je Suche.
export const MODELLE = {
  "claude-opus-5-5": { name: "Claude Opus 5.5 (Standard, sehr gründlich)", in: 4, out: 20 },
  "claude-sonnet-5-5": { name: "Claude Sonnet 5.5 (halb so teuer)", in: 2, out: 10 },
};
const SUCHE_USD = 0.01;

export class KiNichtVerfuegbar extends Error {}

let sdkPromise;
async function client() {
  const key = settings.get("apiKey");
  if (!key) throw new KiNichtVerfuegbar("Für Live-Erklärungen fehlt ein API-Schlüssel (Einstellungen).");
  if (!navigator.onLine) throw new KiNichtVerfuegbar("Ohne Internet gibt es keine Live-Erklärung.");
  const tag = new Date().toISOString().slice(0, 10);
  const kosten = settings.get("kiKosten") || {};
  const limit = +settings.get("kiTageslimit") || 1;
  if ((kosten[tag] || 0) >= limit) throw new KiNichtVerfuegbar(`Tageslimit von ${limit.toFixed(2).replace(".", ",")} $ erreicht. Morgen geht es weiter, oder das Limit in den Einstellungen erhöhen.`);
  sdkPromise = sdkPromise || import(SDK_URL);
  let mod;
  try { mod = await sdkPromise; } catch { sdkPromise = null; throw new KiNichtVerfuegbar("Die KI-Bibliothek konnte nicht geladen werden. Internet prüfen."); }
  const Anthropic = mod.default || mod.Anthropic;
  return { c: new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true }), Anthropic };
}

function kostenBuchen(usage) {
  const m = MODELLE[settings.get("kiModell")] || MODELLE["claude-opus-5-5"];
  const u = usage || {};
  const suchen = u.server_tool_use?.web_search_requests || 0;
  const usd = ((u.input_tokens || 0) * m.in + (u.cache_creation_input_tokens || 0) * m.in * 1.25 + (u.cache_read_input_tokens || 0) * m.in * 0.05 + (u.output_tokens || 0) * m.out) / 1e6 + suchen * SUCHE_USD;
  const tag = new Date().toISOString().slice(0, 10);
  const k = settings.get("kiKosten") || {};
  k[tag] = (k[tag] || 0) + usd;
  settings.set("kiKosten", k);
  return usd;
}

export const SYSTEM = `Du erklärst öffentliche Haushalte in Deutschland für einen interessierten Laien: Er weiß ein bisschen, aber nicht alles, und möchte etwas lernen.

So schreibst du:
- Deutsch, klar und konkret. Kurze Absätze, keine Floskeln, keine Werbewörter, keine Dreierlisten als Stilmittel.
- Zuerst in ein bis zwei Sätzen, was mit dem Geld bezahlt wird, mit einem greifbaren Beispiel.
- Dann, falls die Daten es zeigen, wie sich der Betrag entwickelt hat und was die Gründe sind.
- Gründe für Veränderungen nennst du nur, wenn du sie belegen kannst (Websuche: Bundestag, Ministerien, Rechnungshof, Statistische Ämter, seriöse Presse). Kannst du es nicht belegen, sag das ausdrücklich, statt zu raten.
- Politisch neutral: keine Bewertung, ob eine Ausgabe gut oder schlecht ist. Wenn es eine öffentliche Debatte gibt, nenne die Positionen knapp und fair.
- Zahlen aus dem mitgeschickten Datenblock sind maßgeblich. Weichen Quellen davon ab, sag es und erkläre, woran es liegen kann (zum Beispiel Soll gegen Ist, Entwurf gegen beschlossenen Haushalt, Kernhaushalt gegen Sondervermögen).
- Beträge im deutschen Format (1.234,5 Mio. €). Höchstens etwa 250 Wörter, außer der Nutzer fragt nach mehr.
- Kein Markdown außer **fett** für höchstens zwei Stellen und einfachen Spiegelstrichen.`;

/**
 * Stellt eine Frage. verlauf: [{role, content}] (bisheriger Chat), kontext: Datenblock als Text.
 * onText(stückchen) wird während des Schreibens aufgerufen.
 * Rückgabe: { text, quellen: [{titel, url}], usd }
 */
export async function frage({ verlauf, kontext, frage: f, onText, signal }) {
  const { c } = await client();
  const model = MODELLE[settings.get("kiModell")] ? settings.get("kiModell") : "claude-opus-5-5";
  const messages = [...verlauf];
  if (!messages.length) messages.push({ role: "user", content: `Datenblock aus dem Haushalt-Kompass:\n${kontext}\n\nFrage: ${f}` });
  else messages.push({ role: "user", content: f });
  let usd = 0;
  let text = "";
  const quellen = new Map();
  for (let runde = 0; runde < 4; runde++) {
    const stream = c.beta.messages.stream({
      model,
      max_tokens: 64000,
      system: SYSTEM,
      messages,
      tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 4, user_location: { type: "approximate", country: "DE" } }],
      output_config: { effort: settings.get("kiAufwand") || "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    }, { signal });
    stream.on("text", (t) => { text += t; onText?.(t); });
    const msg = await stream.finalMessage();
    usd += kostenBuchen(msg.usage);
    for (const b of msg.content) {
      if (b.type === "text" && b.citations) for (const ci of b.citations) if (ci.url) quellen.set(ci.url, ci.title || ci.url);
    }
    if (msg.stop_reason === "refusal") throw new KiNichtVerfuegbar("Die KI hat diese Frage nicht beantwortet. Bitte anders formulieren.");
    if (msg.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: msg.content });
      continue;
    }
    messages.push({ role: "assistant", content: msg.content });
    break;
  }
  return { text, quellen: [...quellen].map(([url, titel]) => ({ url, titel })), usd, verlauf: messages };
}

export function kostenHeute() {
  const tag = new Date().toISOString().slice(0, 10);
  return (settings.get("kiKosten") || {})[tag] || 0;
}

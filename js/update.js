// Knopf „Daten jetzt aktualisieren“: startet den GitHub-Ablauf, der die Daten neu lädt und veröffentlicht.
import { settings } from "./settings.js";

const WORKFLOW = "daten-aktualisieren.yml";

export async function aktualisieren(idx) {
  const repo = idx.repo || "TimsApps1/haushalt-kompass";
  const seite = `https://github.com/${repo}/actions/workflows/${WORKFLOW}`;
  const token = settings.get("githubToken");
  if (!token) {
    window.open(seite, "_blank", "noopener");
    return "Die GitHub-Seite ist geöffnet. Dort auf „Run workflow“ tippen. Nach etwa 5 Minuten die App neu laden.";
  }
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW}/dispatches`, {
      method: "POST",
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28" },
      body: JSON.stringify({ ref: "main" }),
    });
    if (r.status === 204) return "Aktualisierung gestartet. Nach etwa 5 Minuten die App neu laden.";
    if (r.status === 401 || r.status === 403) return "Der GitHub-Schlüssel wird nicht akzeptiert. Bitte in den Einstellungen prüfen (Recht „Actions: Read and write“).";
    return `GitHub meldet Fehler ${r.status}. Du kannst die Aktualisierung auch hier starten: ${seite}`;
  } catch {
    return "Keine Verbindung zu GitHub. Bitte Internet prüfen.";
  }
}

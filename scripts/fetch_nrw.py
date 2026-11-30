"""Nordrhein-Westfalen: Haushaltspläne und Haushaltsrechnungen als „Rohdaten“-XLS des Finanzministeriums.

  python3 scripts/fetch_nrw.py [--offline]      (benötigt xlrd)

Quelle: Ministerium der Finanzen NRW, www.haushalt.fm.nrw.de (Katalog: open.nrw). Amtliches Werk (§ 5 UrhG).
Je Titel: Einzelplan, Kapitel, Gruppe, Zählnummer, Funktion, Betrag in Euro. Namen der Einzelpläne und
Kapitel stehen nicht in den XLS-Dateien, sondern auf den HTML-Übersichtsseiten des Plans (hp.html, hp_NN.html).

Hinweis Zertifikat: Der Server liefert sein Zwischenzertifikat nicht mit. Es liegt in scripts/certs und wird
zusätzlich geladen. Die Prüfung der Verschlüsselung bleibt voll eingeschaltet.
Neue Jahre/Nachträge: unten in PLAENE bzw. RECHNUNGEN ergänzen (bei mehreren Fassungen die neueste).
"""
import html
import json
import os
import re
import ssl
import subprocess
import sys
import urllib.request
from datetime import date, datetime
from email.utils import parsedate_to_datetime
from pathlib import Path

import xlrd

BASIS = "https://www.haushalt.fm.nrw.de/daten/"
CACHE = Path(".cache/nrw")
OFFLINE = "--offline" in sys.argv
PLAENE = {  # Jahr: (Ordner, Datei, Status-Text)
    2022: ("hh2022_1.ges", "2022/HHP-2022N1R-Rohdaten.xls", "Haushaltsplan 2022 mit 1. Nachtrag"),
    2023: ("hh2023.ges", "2023/Haushaltsplan_2023_Rohdaten.xls", "Haushaltsplan 2023"),
    2024: ("hh2024_1.ges", "2024/HHP-2024N1R-Rohdaten.xls", "Haushaltsplan 2024 mit 1. Nachtrag"),
    2025: ("hh2025.ges", "2025/Haushaltsplan_2025_Rohdaten.xls", "Haushaltsplan 2025"),
    2026: ("hh2026.ges", "2026/Haushaltsplan_2026_Rohdaten.xls", "Haushaltsgesetz 2026 vom 18.12.2025"),
}
RECHNUNGEN = [2022, 2023, 2024, 2025, 2026]

ctx = ssl.create_default_context()
for extra in [os.environ.get("SSL_CERT_FILE"), os.environ.get("REQUESTS_CA_BUNDLE")]:
    if extra and Path(extra).exists():
        ctx.load_verify_locations(extra)
ctx.load_verify_locations(str(Path(__file__).parent / "certs" / "globalsign-gcc-r46-dv-tls-ca-2025.pem"))


def laden(url, datei):
    CACHE.mkdir(parents=True, exist_ok=True)
    ziel = CACHE / datei
    if OFFLINE:
        return (ziel, (CACHE / (datei + ".stand")).read_text().strip()) if ziel.exists() else None
    req = urllib.request.Request(url, headers={"User-Agent": "haushalt-kompass (Datenabruf)"})
    try:
        with urllib.request.urlopen(req, context=ctx, timeout=120) as r:
            daten = r.read()
            lm = r.headers.get("Last-Modified")
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise
    if len(daten) < 2000:
        return None
    ziel.write_bytes(daten)
    stand = parsedate_to_datetime(lm).date().isoformat() if lm else date.today().isoformat()
    (CACHE / (datei + ".stand")).write_text(stand)
    return ziel, stand


def namen(ordner, jahr):
    """Einzelplan- und Kapitelnamen von den HTML-Seiten des Plans."""
    ep, kap = {}, {}
    r = laden(f"{BASIS}{ordner}/daten/html/hp.html", f"hp_{jahr}.html")
    if not r:
        return ep, kap
    s = r[0].read_text(encoding="utf-8", errors="replace")
    for nr, name in re.findall(r'href="hp_(\d\d)\.html"[^>]*>([^<]+)<', s):
        ep[nr] = html.unescape(name).strip()
    for nr in ep:
        r2 = laden(f"{BASIS}{ordner}/daten/html/hp_{nr}.html", f"hp_{jahr}_{nr}.html")
        if not r2:
            continue
        t = r2[0].read_text(encoding="utf-8", errors="replace")
        paare = re.findall(r'kap(\d{3})\.pdf"[^>]*>([^<]+)<', t)
        for i in range(len(paare) - 1):
            k, a = paare[i]
            k2, b = paare[i + 1]
            if k == k2 and re.fullmatch(r"\d\d\.\d{3}", a.strip()):
                kap[nr + k] = html.unescape(b).strip()
    return ep, kap


def zeilen_aus(datei, spalte):
    wb = xlrd.open_workbook(str(datei))
    sh = wb.sheet_by_index(0)
    kopf = [str(c).strip() for c in sh.row_values(0)]
    i = {n: kopf.index(n) for n in ["Einzelplan", "Kapitel", "Gruppe", "Zählnummer", "Funktion", "Zweckbestimmung"]}
    iv = next(j for j, n in enumerate(kopf) if re.match(spalte, n))
    out = []
    for r in range(1, sh.nrows):
        v = sh.row_values(r)
        try:
            ep, kp, gr, zn = int(v[i["Einzelplan"]]), int(v[i["Kapitel"]]), int(v[i["Gruppe"]]), int(v[i["Zählnummer"]])
        except (ValueError, TypeError):
            continue
        betrag = round(float(v[iv] or 0))
        if not betrag:
            continue
        fkt = v[i["Funktion"]]
        fkz = f"{int(fkt):03d}" if str(fkt).strip() not in ("", "0", "0.0") else ""
        grp = f"{gr:03d}"
        ea = "E" if grp[0] in "0123" else "A"
        out.append([ea, f"{ep:02d}{kp:03d}", f"{grp}{zn:02d}", " ".join(str(v[i["Zweckbestimmung"]]).split()), fkz, grp, betrag])
    return out


def main():
    datensaetze = []
    alle_namen = {}
    for jahr, (ordner, pfad, text) in PLAENE.items():
        r = laden(f"{BASIS}{ordner}/daten/pdf/{pfad}", Path(pfad).name)
        if not r:
            print("fehlt:", pfad)
            continue
        ep, kap = namen(ordner, jahr)
        alle_namen[jahr] = (ep, kap)
        z = zeilen_aus(r[0], r"Ansatz %d" % jahr)
        datensaetze.append(dict(jahr=jahr, art="soll", status="beschlossen", statusText=text, stand=r[1], zeilen=z,
                                dict={"ep": ep, "kap": kap},
                                quellen=[{"titel": f"Ministerium der Finanzen NRW: {text}, Rohdaten", "url": f"{BASIS}{ordner}/daten/pdf/{pfad}"}]))
    for jahr in RECHNUNGEN:
        datei = f"Haushaltsrechnung-{jahr}-Rohdaten.xls"
        url = f"{BASIS}haushaltsrechnung/hh{jahr}.ges/daten/pdf/{jahr}/{datei}"
        r = laden(url, datei)
        if not r:
            continue
        nahe = min(alle_namen, key=lambda j: abs(j - jahr))
        ep, kap = alle_namen.get(jahr, alle_namen[nahe])
        z = zeilen_aus(r[0], r"Ist-Betrag")
        datensaetze.append(dict(jahr=jahr, art="ist", status="abgeschlossen", statusText=f"Haushaltsrechnung {jahr}", stand=r[1], zeilen=z,
                                dict={"ep": ep, "kap": kap},
                                quellen=[{"titel": f"Ministerium der Finanzen NRW: Haushaltsrechnung {jahr}, Rohdaten", "url": url}]))
    for d in datensaetze:
        d.update(lizenz="Amtliches Werk (§ 5 UrhG)", meta={"ressortName": "Ministerien"})
    Path(".cache/nrw/datensaetze.json").write_text(json.dumps(datensaetze, ensure_ascii=False))
    # Schreiben über die gemeinsame Node-Bibliothek (gleiches Format wie alle anderen Haushalte)
    subprocess.run(["node", "scripts/veroeffentlichen.mjs", "nrw", ".cache/nrw/datensaetze.json", json.dumps({
        "beschreibung": "Landeshaushalt Nordrhein-Westfalen bis auf jeden Titel: Plan 2022–2026, tatsächliche Zahlen (Ist) aus den Haushaltsrechnungen.",
        "quellen": [{"titel": "Ministerium der Finanzen NRW: Haushaltsdaten", "url": "https://www.haushalt.fm.nrw.de/"},
                    {"titel": "open.nrw: Haushaltsplan und Haushaltsrechnung NRW (Rohdaten)", "url": "https://open.nrw/dataset/nrw__haushaltsplan__1572506725"}],
    }, ensure_ascii=False)], check=True)


main()

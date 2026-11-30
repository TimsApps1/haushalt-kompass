"""Einwohner und Bruttoinlandsprodukt für Pro-Kopf- und BIP-Anteile.

Quelle: Arbeitskreis „Volkswirtschaftliche Gesamtrechnungen der Länder“ (VGRdL),
Reihe 1 Band 1, Berechnungsstand August 2025/Februar 2026 (veröffentlicht 03/2026):
  Tabelle 1.1  Bruttoinlandsprodukt in jeweiligen Preisen, Mio. Euro
  Tabelle 13.  Einwohnerinnen und Einwohner (Jahresdurchschnitt), Tausend
Eine Quelle für Bund und Länder, damit die Werte zueinander passen.

Aufruf (einmal im Jahr, wenn ein neuer Berechnungsstand erscheint):
  curl -o .cache/vgr_r1b1.xlsx https://www.statistikportal.de/sites/default/files/2026-03/vgrdl_r1b1_bs2025_0.xlsx
  python3 scripts/build-bezug.py
Benötigt openpyxl.
"""
import json
import openpyxl

QUELLE = ("Arbeitskreis VGR der Länder, Reihe 1 Band 1, Berechnungsstand August 2025/Februar 2026, "
          "statistikportal.de (Einwohner: Jahresdurchschnitt; BIP: jeweilige Preise)")
URL = "https://www.statistikportal.de/de/vgrdl/publikationen"
SPALTE = {"bund": "Deutschland", "nrw": "Nordrhein-Westfalen", "by": "Bayern", "be": "Berlin", "st": "Sachsen-Anhalt"}
AB = 2012

wb = openpyxl.load_workbook(".cache/vgr_r1b1.xlsx", read_only=True, data_only=True)


def tabelle(blatt, faktor):
    ws = wb[blatt]
    kopf, werte = None, {}
    for r in ws.iter_rows(values_only=True):
        if r and r[0] == "Jahr":
            kopf = [str(c or "").replace("_x000D_", "").replace("\n", "").replace("-", "").replace(" ", "") for c in r]
            continue
        if kopf and r and isinstance(r[0], (int, str)) and str(r[0]).isdigit() and len(str(r[0])) == 4:
            jahr = int(r[0])
            if jahr in werte.get("_gesehen", set()):
                break  # zweiter Block (Veränderungsraten) beginnt
            werte.setdefault("_gesehen", set()).add(jahr)
            for hid, name in SPALTE.items():
                i = kopf.index(name.replace("-", "").replace(" ", ""))
                if r[i] is not None and jahr >= AB:
                    werte.setdefault(hid, {})[str(jahr)] = round(float(r[i]) * faktor)
    werte.pop("_gesehen", None)
    return werte


bip = tabelle("1.1", 1e6)
ew = tabelle("13.", 1e3)
idx = json.load(open("data/haushalte.json", encoding="utf-8"))
for h in idx["haushalte"]:
    if h["id"] in SPALTE:
        h["einwohner"] = ew[h["id"]]
        h["bip"] = bip[h["id"]]
        h["einwohnerQuelle"] = QUELLE + " – " + URL
        h["bipQuelle"] = QUELLE + " – " + URL
json.dump(idx, open("data/haushalte.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print({k: (v.get("2025"), bip[k].get("2025")) for k, v in ew.items()})

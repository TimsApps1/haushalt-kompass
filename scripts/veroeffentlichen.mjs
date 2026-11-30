// Hilfsprogramm für Python-Importe: node scripts/veroeffentlichen.mjs <haushalt-id> <datensaetze.json> '<extra-json>'
import { readFileSync } from "node:fs";
import { veroeffentlichen } from "./lib.mjs";

const [hid, datei, extra] = process.argv.slice(2);
veroeffentlichen(hid, JSON.parse(readFileSync(datei, "utf8")), extra ? JSON.parse(extra) : {});

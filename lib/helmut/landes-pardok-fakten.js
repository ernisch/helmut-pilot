"use strict";

const { createHash } = require("node:crypto");
const { tagDesWerts } = require("./brandenburg-landtag-presseartikelstand");

const ROHFELD = "helmutPardokBeleg";
const hash = value => createHash("sha256").update(value).digest("hex");
const FINGERABDRUCK = /^pardok-[a-f0-9]{40}$/;
const WAHLPERIODEN = {
  "be-landtag-pardok-wp20": ["berlin", "BLN", "20"],
  "be-plenum": ["berlin", "BLN", "19"],
  "bb-plenum": ["brandenburg", "BRA", "8"]
};
const VORGANGSTYPEN = new Set(["Anfrage", "Antrag", "Debatte", "Gesetzgebung", "Sonstiges"]);
const DOKUMENTARTEN = new Set(["Drucksache", "Plenarprotokoll", "Ausschussprotokoll"]);
const BERATUNGSTYPEN = new Set(["Behandlung im Ausschuss", "Behandlung im Plenum"]);

function rawHash(fingerabdruck) {
  // PARDOK-Dokumente können dieselbe PDF-Datei teilen. Ihre amtliche
  // Dokumentidentität bleibt deshalb auch im regulären Speicher erhalten.
  return hash("helmut-landes-pardok-v1:" + fingerabdruck);
}

function lese(doc = {}) {
  if ((doc.source_type || doc.sourceType) !== "parliament") return null;
  const [land, herkunft, wahlperiode] = WAHLPERIODEN[doc.source_id || doc.sourceId] || [];
  if (!land || (doc.source_id && doc.sourceId && doc.source_id !== doc.sourceId)
      || (doc.source_type && doc.sourceType && doc.source_type !== doc.sourceType)
      || String(doc.wahlperiode) !== wahlperiode) return null;
  const gespeichert = Object.hasOwn(doc, "landes_pardok") ? doc.landes_pardok : doc.raw?.[ROHFELD];
  const angabe = gespeichert || doc.raw;
  if (!angabe || angabe.land !== land || angabe.herkunft !== herkunft || !DOKUMENTARTEN.has(angabe.dokumentart)) return null;
  const fingerabdruck = gespeichert ? gespeichert.fingerabdruck : doc.content_hash;
  if (!FINGERABDRUCK.test(fingerabdruck || "")) return null;
  if (gespeichert ? doc.content_hash !== rawHash(fingerabdruck) || doc.id !== "rd-" + doc.content_hash
    : doc.id !== "raw-" + hash(fingerabdruck).slice(0, 16)) return null;
  const extern = typeof angabe.externe_id === "string" ? angabe.externe_id : "";
  if (land === "berlin" ? !/^D-\d+$/.test(extern) : !/^V-\d+#[a-z\d]+$/i.test(extern)) return null;
  const nummer = /^V-\d{1,12}$/.test(angabe.vorgangsnummer || "")
    && (land === "berlin" || extern.split("#")[0] === angabe.vorgangsnummer) ? angabe.vorgangsnummer : null;
  return {
    land, herkunft, wahlperiode, fingerabdruck, externe_id: extern,
    vorgangsnummer: nummer,
    vorgangstyp: nummer && VORGANGSTYPEN.has(angabe.vorgangstyp) ? angabe.vorgangstyp : null,
    dokumentdatum: tagDesWerts(angabe.dokumentdatum),
    dokumentart: angabe.dokumentart,
    dokumenttyp: BERATUNGSTYPEN.has(angabe.dokumenttyp) ? angabe.dokumenttyp : null
  };
}

module.exports = { ROHFELD, rawHash, lese };

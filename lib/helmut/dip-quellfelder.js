"use strict";

// Begrenzte Originalfelder des vorhandenen DIP Adapters. Das ist eine Bindung
// von Dokumentmetadaten, KEINE Interpretation des Dokuments oder Faktenfreigabe.
// Kein Rohpayload, keine Personenbiografien, kein PDF Volltext. Die oeffentlichen
// Urheber und Ressortlabels werden schon im DIP Pfad gelesen; ihre Rollen sollen
// nicht in einer untypisierten summary verschwinden.
const crypto = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { publikationsdatum, MAX_LAGE_QUELLENEINGABE_ZEICHEN } = require("./quellen-zeitvertrag");
// Die historische Titelgröße dient nur der Abrechnung des bisherigen
// Metadatenbudgets. Der vollständige Originalbeleg bleibt separat begrenzt.
const TITEL_BASISGRENZE = 600;
const BASIS_BELEGGROESSE = 5000;
const KEYS = ["version", "herkunft", "dokumentId", "originaltitel", "dokumenttyp", "dokumentart",
  "urheber", "ressort", "datum", "bindung"];
const KEYS_V2 = [...KEYS.slice(0, -1), "vorgangsbezug", "bindung"];
// Eine Rede im Plenum hat eine eigene Herkunft: Ihre Kennung zählt DIP getrennt von den Drucksachen.
const REDE = "dip-api-rede";
const KEYS_REDE = [...KEYS_V2.slice(0, -1), "rede", "bindung"];
const REDE_KEYS = ["redner", "rolle", "protokoll", "seite", "pdfUrl", "schlagworte"];
// Seit 02.01.2027: amtliche Personenkennung der Rede und die Kennung, die DIP diesem Namen als einzigem Bundestagsmitglied
// zuordnet (null, wenn nicht eindeutig). Belege ohne beide Felder bleiben lesbar, ihre Person gilt als ungeklärt.
const REDE_PERSON_KEYS = ["personId", "mitgliedId"];
const PERSON = /^[1-9]\d{0,14}$/;
const VORGANG_KEYS = ["id", "titel", "vorgangstyp"];
const BIND_KEYS = ["titel", "url", "publikation", "typ"];
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const feld = (v, max) => typeof v === "string" && v.trim() && v.length <= max
  && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(v) ? v : null;
const datum = v => publikationsdatum(v)?.iso || null;
const objekt = v => v && typeof v === "object" && !Array.isArray(v);
const exakt = (v, keys) => objekt(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));

function url(value) {
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.username || u.password || u.port
      || !["dip.bundestag.de", "dserver.bundestag.de"].includes(u.hostname)) return null;
    return u.href;
  } catch { return null; }
}
// Diagnosebelege bestehen nur aus festen Feldpfaden, Regelcodes und Formdaten.
// Insbesondere gelangen keine Texte, URLs, Personen- oder Headerwerte hinein.
function diagnose(phase, feld, grund, reproduktion = {}) {
  return { version: 1, phase, feld, grund, reproduktion };
}
class Abgewiesen extends Error {
  constructor(feld, grund, reproduktion) {
    super(grund);
    this.feld = feld;
    this.reproduktion = reproduktion;
  }
}
function stop(feld, grund, reproduktion) { throw new Abgewiesen(feld, grund, reproduktion); }
function typ(v) { return v === null ? "null" : Array.isArray(v) ? "array" : typeof v; }
function pruefe(phase, work, beiAblehnung) {
  try { return work(); }
  catch (error) {
    if (beiAblehnung) beiAblehnung(error instanceof Abgewiesen
      ? diagnose(phase, error.feld, error.message, error.reproduktion)
      : diagnose(phase, "dokument", "pruefung-fehlgeschlagen"));
    return null;
  }
}
function text(v, max, pfad) {
  if (feld(v, max)) return v;
  if (typeof v !== "string") stop(pfad, "text-erwartet", { typ: typ(v) });
  if (!v.trim()) stop(pfad, "text-leer", { typ: "string" });
  if (v.length > max) stop(pfad, "text-zu-lang", { typ: "string", laenge: v.length, grenze: max });
  stop(pfad, "steuerzeichen", { typ: "string" });
}
function array(v, pfad) {
  if (!Array.isArray(v)) stop(pfad, "liste-erwartet", { typ: typ(v) });
  if (v.length > 20) stop(pfad, "liste-zu-lang", { typ: "array", laenge: v.length, grenze: 20 });
  return v;
}
function liste(v, pfad, waehle) {
  return v == null ? null : array(v, pfad).map((eintrag, index) => waehle(eintrag, `${pfad}[${index}]`));
}
const URHEBER_KEYS = ["titel", "bezeichnung", "einbringer", "rolle"];
const RESSORT_KEYS = ["titel", "federfuehrend"];
function optionalText(v, pfad) { return v == null ? null : text(v, 160, pfad); }
function optionalBool(v, pfad) {
  if (v == null) return null;
  if (typeof v !== "boolean") stop(pfad, "boolean-erwartet", { typ: typ(v) });
  return v;
}
function urheber(u, pfad) {
  if (!objekt(u)) stop(pfad, "objekt-erwartet", { typ: typ(u) });
  text(u.titel || u.bezeichnung, 160, u.titel ? pfad + ".titel" : pfad + ".bezeichnung");
  if (u.rolle != null && !["B", "U"].includes(u.rolle))
    stop(pfad + ".rolle", "rolle-unzulaessig", { typ: typ(u.rolle) });
  return { titel: optionalText(u.titel, pfad + ".titel"), bezeichnung: optionalText(u.bezeichnung, pfad + ".bezeichnung"),
    einbringer: optionalBool(u.einbringer, pfad + ".einbringer"), rolle: u.rolle ?? null };
}
function ressort(r, pfad) {
  if (!objekt(r)) stop(pfad, "objekt-erwartet", { typ: typ(r) });
  return { titel: text(r.titel, 160, pfad + ".titel"), federfuehrend: optionalBool(r.federfuehrend, pfad + ".federfuehrend") };
}
function vorgangsbezuege(values) {
  const seen = new Set();
  return array(values, "vorgangsbezug").map((v, index) => {
    const pfad = `vorgangsbezug[${index}]`;
    if (!objekt(v)) stop(pfad, "objekt-erwartet", { typ: typ(v) });
    const id = Number.isSafeInteger(v.id) && v.id > 0 ? String(v.id) : v.id;
    if (typeof id !== "string" || !/^[1-9]\d{0,11}$/.test(id))
      stop(pfad + ".id", "vorgangskennung-ungueltig", { typ: typ(v.id) });
    if (seen.has(id)) stop(pfad + ".id", "vorgangskennung-doppelt", { typ: typ(v.id) });
    const titel = text(v.titel, Infinity, pfad + ".titel");
    const vorgangstyp = text(v.vorgangstyp, 120, pfad + ".vorgangstyp");
    seen.add(id);
    return { id, titel, vorgangstyp };
  });
}
function rede(v, dokument) {
  const R = require("./dip-reden");
  if (!objekt(v)) stop("rede", "objekt-erwartet", { typ: typ(v) });
  const amtlich = R.protokollAusUrl(v.pdfUrl);
  if (!amtlich || amtlich.seite !== null || amtlich.nummer !== v.protokoll) stop("rede.pdfUrl", "protokoll-widerspruechlich");
  if (!/^\d{1,6}[A-D]?$/.test(v.seite || "")) stop("rede.seite", "seite-ungueltig", { typ: typ(v.seite) });
  if (typeof v.rolle !== "string" || v.rolle && !feld(v.rolle, 300)) stop("rede.rolle", "text-erwartet", { typ: typ(v.rolle) });
  if (dokument.bindung.url !== R.redeUrl(dokument.dokumentId)) stop("bindung.url", "bindungsabweichung");
  if (dokument.dokumenttyp !== "Rede" || dokument.dokumentart !== R.ART) stop("dokumentart", "schemaabweichung");
  const mitPerson = REDE_PERSON_KEYS.some(k => Object.hasOwn(v, k));
  if (mitPerson && (!PERSON.test(v.personId) || typeof v.personId !== "string"
    || v.mitgliedId !== null && (typeof v.mitgliedId !== "string" || !PERSON.test(v.mitgliedId)))) stop("rede.personId", "personenkennung-ungueltig");
  return { redner: text(v.redner, 160, "rede.redner"), rolle: v.rolle, protokoll: v.protokoll, seite: v.seite, pdfUrl: v.pdfUrl,
    schlagworte: array(v.schlagworte, "rede.schlagworte").map((s, i) => text(s, 160, `rede.schlagworte[${i}]`)),
    ...(mitPerson ? { personId: v.personId, mitgliedId: v.mitgliedId } : {}) };
}
// Kennung über beide Zählungen hinweg eindeutig; Drucksachen behalten ihre bisherige Form.
const kennung = b => b ? (b.herkunft === REDE ? "rede:" : "") + b.dokumentId : null;
function pruefeGroesse(data) {
  const laenge = JSON.stringify(data).length;
  if (laenge > MAX_LAGE_QUELLENEINGABE_ZEICHEN)
    stop("quellfelder", "beleg-zu-gross", { typ: "objekt", laenge, grenze: MAX_LAGE_QUELLENEINGABE_ZEICHEN });
  // Nur kodierte amtliche Titel können über ihre historische Größe hinaus
  // Platz belegen. Das Budget für andere Metadaten wächst dadurch nicht.
  const titel = [data.originaltitel, data.bindung.titel, ...(data.vorgangsbezug || []).map(v => v.titel)];
  const zusatz = titel.reduce((summe, t) => {
    if (t.length <= TITEL_BASISGRENZE) return summe;
    const letztes = t.charCodeAt(TITEL_BASISGRENZE - 1);
    const naechstes = t.charCodeAt(TITEL_BASISGRENZE);
    // Der Abrechnungsschnitt darf kein Unicode-Zeichen auseinanderreißen.
    const trenntPaar = letztes >= 0xD800 && letztes <= 0xDBFF && naechstes >= 0xDC00 && naechstes <= 0xDFFF;
    const basis = t.slice(0, trenntPaar ? TITEL_BASISGRENZE - 1 : TITEL_BASISGRENZE);
    return summe + JSON.stringify(t).length - JSON.stringify(basis).length;
  }, 0);
  const grenze = BASIS_BELEGGROESSE + zusatz;
  if (laenge > grenze) stop("quellfelder", "beleg-zu-gross", { typ: "objekt", laenge, grenze });
}
function bindung(d) {
  return { titel: d.title || "", url: url(d.url || d.canonical_url),
    publikation: datum(d.publishedAt ?? d.published_at ?? d.date),
    typ: d.documentType ?? d.document_type ?? d.type ?? null };
}
function neu(original, normalisiert, beiAblehnung) {
  return pruefe("normalisierung", () => {
    if (!objekt(original)) stop("dokument", "objekt-erwartet", { typ: typ(original) });
    if (!objekt(normalisiert)) stop("dokument", "abbildung-fehlt");
    if (!/^\d+$/.test(normalisiert.id)) stop("id", "dokumentkennung-ungueltig", { typ: typ(original.id) });
    text(original.titel, Infinity, "titel");
    text(normalisiert.title, Infinity, "bindung.titel");
    // Kein Fallbacktyp als gelieferter Dokumenttyp ausgeben.
    const typwert = original.drucksachetyp == null ? null : text(original.drucksachetyp, 80, "drucksachetyp");
    const art = original.dokumentart == null ? null : text(original.dokumentart, 80, "dokumentart");
    const b = bindung(normalisiert);
    if (!b.url) stop("fundstelle.pdf_url", "amtliche-https-adresse-erwartet", { typ: typ(normalisiert.url) });
    const version = original.vorgangsbezug == null ? 1 : 2;
    const data = { version, herkunft: "dip-api-drucksache", dokumentId: normalisiert.id,
      originaltitel: original.titel, dokumenttyp: typwert, dokumentart: art,
      urheber: liste(original.urheber, "urheber", urheber),
      ressort: liste(original.ressort, "ressort", ressort),
      datum: publikationsdatum(original.datum)?.original || null,
      ...(version === 2 ? { vorgangsbezug: vorgangsbezuege(original.vorgangsbezug) } : {}), bindung: b };
    pruefeGroesse(data);
    return { ...data, hash: hash(data) };
  }, beiAblehnung);
}
// Beleg einer bereits geprüften Rede (dip-reden.ausAktivitaet).
function neueRede(r, normalisiert, beiAblehnung) {
  return pruefe("normalisierung", () => {
    const data = { version: 2, herkunft: REDE, dokumentId: normalisiert.id, originaltitel: text(r.amtlicherTitel, 300, "titel"),
      dokumenttyp: "Rede", dokumentart: require("./dip-reden").ART, urheber: null, ressort: null, datum: r.datum,
      vorgangsbezug: vorgangsbezuege(r.vorgaenge), rede: null, bindung: bindung(normalisiert) };
    data.rede = rede({ ...r, mitgliedId: r.mitgliedId ?? null }, data);
    pruefeGroesse(data);
    return { ...data, hash: hash(data) };
  }, beiAblehnung);
}
function schema(v, keys, pfad) {
  if (objekt(v)) {
    const fehlt = keys.find(k => !Object.hasOwn(v, k));
    if (fehlt) stop(pfad + "." + fehlt, "pflichtfeld-fehlt", { typ: "undefined" });
  }
  if (!exakt(v, keys)) stop(pfad, "schemaabweichung", { typ: typ(v) });
}
function lese(d = {}, beiAblehnung) {
  return pruefe("bindung", () => {
    const supplied = [d.dipQuellfelder, d.dip_quellfelder, d.raw?.helmutDipQuellfelder].filter(v => v != null);
    if (!supplied.length) stop("quellfelder", "beleg-fehlt");
    if ((d.sourceId ?? d.source_id) !== "dip" || (d.source_id != null && d.source_id !== "dip"))
      stop("sourceId", "unpassende-quelle");
    const b = supplied[0];
    const istRede = b.herkunft === REDE;
    const keys = istRede ? KEYS_REDE : b.version === 2 ? KEYS_V2 : KEYS;
    schema(b, [...keys, "hash"], "quellfelder");
    schema(b.bindung, BIND_KEYS, "bindung");
    if (![1, 2].includes(b.version)) stop("version", "version-ungueltig");
    if (istRede && b.version !== 2) stop("version", "version-ungueltig");
    if (!istRede && b.herkunft !== "dip-api-drucksache") stop("herkunft", "herkunft-ungueltig");
    if (!/^\d+$/.test(b.dokumentId)) stop("dokumentId", "dokumentkennung-ungueltig", { typ: typ(b.dokumentId) });
    text(b.originaltitel, Infinity, "originaltitel");
    text(b.bindung.titel, Infinity, "bindung.titel");
    if (b.dokumenttyp !== null) text(b.dokumenttyp, 80, "dokumenttyp");
    if (b.dokumentart !== null) text(b.dokumentart, 80, "dokumentart");
    if (b.datum !== null && !publikationsdatum(b.datum)) stop("datum", "datum-ungueltig", { typ: typ(b.datum) });
    const u = b.urheber === null ? null : array(b.urheber, "urheber").map((v, index) => {
      const pfad = `urheber[${index}]`;
      schema(v, URHEBER_KEYS, pfad);
      return urheber(v, pfad);
    });
    const r = b.ressort === null ? null : array(b.ressort, "ressort").map((v, index) => {
      const pfad = `ressort[${index}]`;
      schema(v, RESSORT_KEYS, pfad);
      return ressort(v, pfad);
    });
    let refs = null;
    if (b.version === 2) {
      array(b.vorgangsbezug, "vorgangsbezug").forEach((v, index) => {
        const pfad = `vorgangsbezug[${index}]`;
        schema(v, VORGANG_KEYS, pfad);
        if (typeof v.id !== "string") stop(pfad + ".id", "vorgangskennung-ungueltig", { typ: typ(v.id) });
      });
      refs = vorgangsbezuege(b.vorgangsbezug);
    }
    let redefelder = null;
    if (istRede) {
      schema(b.rede, objekt(b.rede) && REDE_PERSON_KEYS.some(k => Object.hasOwn(b.rede, k)) ? [...REDE_KEYS, ...REDE_PERSON_KEYS] : REDE_KEYS, "rede");
      redefelder = rede(b.rede, b);
    }
    const data = Object.fromEntries(keys.map(k => [k, k === "bindung"
      ? Object.fromEntries(BIND_KEYS.map(f => [f, b.bindung[f]])) : k === "urheber" ? u : k === "ressort" ? r
        : k === "vorgangsbezug" ? refs : k === "rede" ? redefelder : b[k]]));
    pruefeGroesse(data);
    if (b.hash !== hash(data)) stop("hash", "hashabweichung");
    if (supplied.some(x => !isDeepStrictEqual(x, b))) stop("quellfelder", "abbilder-widerspruechlich");
    const aktuell = bindung(d);
    if (hash(aktuell) !== hash(data.bindung)) {
      const feld = BIND_KEYS.find(f => JSON.stringify(aktuell[f]) !== JSON.stringify(data.bindung[f]));
      stop(feld ? "bindung." + feld : "bindung", "bindungsabweichung");
    }
    if (datum(b.datum) !== data.bindung.publikation) stop("bindung.publikation", "datum-widerspruechlich");
    if (!url(data.bindung.url)) stop("bindung.url", "amtliche-https-adresse-erwartet");
    if (d.canonical_url && url(d.canonical_url) !== data.bindung.url) stop("canonical_url", "bindungsabweichung");
    return { ...data, hash: b.hash };
  }, beiAblehnung);
}
// Nur wenn die Rede genau von dem einzigen Bundestagsmitglied dieses Namens stammt, sonst null.
const redeMitglied = rede => rede?.personId && rede.personId === rede.mitgliedId ? rede.personId : null;
function quellenangaben(d = {}) {
  const b = lese(d);
  if (!b) return null;
  const ueberwiesen = b.rede ? null : require("./dip-bezug").ueberweisung(d.summary);
  return { herkunft: b.herkunft, belegt: "Dokumentmetadaten, keine Inhaltspruefung",
    quellfelderHash: b.hash, originaltitel: b.originaltitel,
    dokumenttyp: b.dokumenttyp, dokumentart: b.dokumentart,
    urheberLautDIP: b.urheber, ressortLautDIP: b.ressort,
    dokumentdatum: b.datum, ereignisdatum: null,
    ...(b.version === 2 ? { vorgangsbezuegeLautDIP: b.vorgangsbezug } : {}),
    ...(b.rede ? { redeLautDIP: { redner: b.rede.redner, rolle: b.rede.rolle,
      fundstelle: require("./dip-reden").fundstelle(b.rede), ...(redeMitglied(b.rede) ? { mitgliedId: redeMitglied(b.rede) } : {}) } } : {}),
    ...(ueberwiesen ? { ueberweisungLautDIP: ueberwiesen } : {}) };
}

// Die Rollen-/Ressortprojektion am Anfang eines DIP-Auszuges ist
// Metadatenkopf. Nur der verbleibende Originaltext kann Inhalt belegen.
function auszugOhneMetadaten(auszug, dokumentangaben) {
  const normalisiere = s => String(s || "").replace(/\s+/g, " ").trim();
  const rollen = [
    (dokumentangaben.urheberLautDIP || []).map(u => u.titel || u.bezeichnung).filter(Boolean).join(", "),
    (dokumentangaben.ressortLautDIP || []).map(r => r.titel).filter(Boolean).join(", ")
  ].filter(Boolean).join(" · ");
  // Die Überweisung ist eine DIP-Angabe und kein Text der Drucksache.
  const text = require("./dip-bezug").ohneUeberweisungstext(normalisiere(auszug));
  // Rohbestand kann den Kopf bereits ohne HTML oder als Satzpräfix enthalten.
  const koepfe = [normalisiere(rollen), require("./dedup").normalisiereRohtext(rollen)];
  for (const kopf of koepfe) {
    if (!kopf) continue;
    if (kopf.startsWith(text) || text === kopf + " —") return "";
    if (text.startsWith(kopf + " — ")) return text.slice(kopf.length + " — ".length);
  }
  return text;
}

function ausgabebeleg(d, angezeigt) {
  const q = lese(d);
  return q && angezeigt === q.bindung.url && /^rd-[a-f0-9]{64}$/.test(d.id || "")
    ? { dipDokumentbeleg: { documentId: d.id, quellfelderHash: q.hash, url: angezeigt } } : {};
}

// Nur körperschaftliche Einbringer aus dem gebundenen DIP-Feld `urheber`.
// Die Bezeichnung einer Fraktion im Dokumenttitel belegt keine Urheberschaft.
function verknuepfteFraktionsaktivitaet(angezeigt, datum, quellfelderHash, passendeFraktion, dokumenttyp = null) {
  const { BUNDESTAG_21 } = require("./quellenarchitektur/seeds/parlamentszusammensetzung");
  const pdf = /^https:\/\/dserver\.bundestag\.de\/btd\/(\d{2})\/(\d{3})\/\1(\d{5,7})\.pdf$/.exec(angezeigt);
  if (!pdf || Number(pdf[1]) !== BUNDESTAG_21.wahlperiode || !pdf[3].startsWith(pdf[2]) || Number(pdf[3]) === 0) return null;
  const fraktionen = BUNDESTAG_21.fraktionen.filter(passendeFraktion).map(({ key, name }) => ({ id: `group-bt-${key}`, name }));
  if (!fraktionen.length) return null;
  return {
    dokumentnummer: `${Number(pdf[1])}/${Number(pdf[3])}`, dokumenttyp, datum,
    originalUrl: angezeigt, quellfelderHash, fraktionen,
    quelle: "Deutscher Bundestag/Bundesrat – DIP", dokumentbezeichnung: "BT-Drs.",
    dipUrl: "https://dip.bundestag.de/", dipHinweis: "Originaldaten kostenlos bei DIP",
    bearbeitung: "Strukturierte DIP-Metadaten ausgewählt und Fraktionen zugeordnet."
  };
}

function fraktionsaktivitaet(d, angezeigt) {
  const q = lese(d);
  if (!q || angezeigt !== q.bindung.url || q.dokumentart !== "Drucksache" || !q.dokumenttyp || !q.datum) return null;
  const namen = new Set((q.urheber || []).filter(u => u.einbringer === true && u.titel)
    .map(u => u.titel.trim().normalize("NFC").toLowerCase()));
  return verknuepfteFraktionsaktivitaet(angezeigt, q.datum, q.hash, ({ name }) => {
    const kurzname = name.toLowerCase();
    return namen.has(`fraktion ${kurzname}`) || namen.has(`fraktion der ${kurzname}`);
  }, q.dokumenttyp);
}

function fraktionsaktivitaetAusProjektion(d, angezeigt) {
  if (!d || d.source_id !== "dip" || d.url !== angezeigt || (d.canonical_url && d.canonical_url !== angezeigt)
      || !/^[a-f0-9]{64}$/.test(d.dip_hash || "") || !/^\d{4}-\d{2}-\d{2}$/.test(d.dip_tag || "")
      || !publikationsdatum(d.dip_tag) || !Array.isArray(d.dip_fraktionen) || d.dip_fraktionen.length > 10
      || new Set(d.dip_fraktionen).size !== d.dip_fraktionen.length) return null;
  return verknuepfteFraktionsaktivitaet(angezeigt, d.dip_tag, d.dip_hash, ({ key }) => d.dip_fraktionen.includes(key));
}

// DIP liefert für Drucksachen häufig nur den Kalendertag. Die bestätigte
// Aufnahme begrenzt den möglichen Publikationszeitraum, ohne eine Uhrzeit zu
// setzen. Bei historischen Ansichten darf die Aufnahme nicht in der Zukunft liegen.
function publikationsfenster(d, von, bis, beleg = lese(d)) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(beleg?.datum || "")) return null;
  return tagImFenster(d, beleg.datum, von, bis) || tagImFenster(d, ereignistag(d, beleg), von, bis);
}
// Der jüngste amtlich belegte Tag: Dokumentdatum oder spätere Ausschussüberweisung.
// Das Dokumentdatum selbst bleibt überall unverändert sichtbar.
function ereignistag(d, beleg = lese(d)) {
  if (!beleg?.datum || beleg.herkunft === REDE) return beleg?.datum || null;
  const tag = require("./dip-bezug").ueberweisung(d.summary)?.datum;
  return tag && tag > beleg.datum.slice(0, 10) ? tag : beleg.datum;
}
// Neu fürs Briefing. DIP nennt nur Kalendertage und liefert frühestens am Folgetag (gemessen
// 01.01.2027: 199 Dokumente, keines am eigenen Tag, 175 nach ein bis fünf Tagen). Der Tag
// liegt damit immer vor dem Fenster seit dem letzten Briefing. Neu ist ein Dokument deshalb, wenn
// es in diesem Fenster ankam und sein belegter Tag höchstens sieben Tage davor liegt: das
// Dokumentdatum oder die Überweisung an einen Ausschuss des übergebenen Mandats. Der Abruf
// allein macht nichts neu: Ein alter Tag bleibt alt, angezeigt wird weiter das Dokumentdatum.
const TAGE_BIS_ERFASSUNG = 7;
function erfassungImFenster(tag, erfasstAm, von, bis) {
  const F = require("./briefing-frische"), am = Date.parse(erfasstAm || "");
  const beginn = /^\d{4}-\d{2}-\d{2}$/.test(tag || "") ? F.berlinZeitpunkt(tag, 0, 0) : null;
  const frueheste = beginn && F.berlinTagVerschieben(F.berlinTagKey(new Date(am)) || "", -TAGE_BIS_ERFASSUNG);
  return Boolean(frueheste) && F.berlinTagKey(beginn) === tag && tag >= frueheste
    && beginn.getTime() <= am && am >= von && am <= bis;
}
function neuErfasst(d, von, bis, profile = null) {
  if (![d?.source_id, d?.sourceId].includes("dip")) return null;
  const beleg = lese(d), am = abrufzeit(d);
  const ueberwiesen = eigeneUeberweisung(d, profile, new Date(bis), beleg);
  const tag = ueberwiesen?.datum || beleg?.datum;
  return am && erfassungImFenster(tag, am, von, bis) ? { tag, erfasstAm: am, ueberwiesen } : null;
}
// Nur eine Überweisung nach dem Dokumentdatum ist ein eigenes, späteres Ereignis.
function eigeneUeberweisung(d, profile, jetzt, beleg = lese(d)) {
  if (!profile || !beleg?.datum || beleg.herkunft === REDE) return null;
  return abDokumentdatum(require("./dip-bezug").eigeneUeberweisung(String(d.summary || ""), profile, jetzt), beleg.datum);
}
const abDokumentdatum = (u, datum) => u && u.datum >= datum.slice(0, 10) ? u : null;
// Die Lagekarte trägt keinen Rohauszug. Ihre Quelle behält deshalb den Überweisungskopf,
// mandatsneutral mit allen Ausschüssen. Den Satz bildet erst der Leser für sein Profil.
// Redner und geklärte Mitgliedskennung einer Rede, damit auch gespeicherte Quellen die eigene Rede belegen.
function redebeleg(d) {
  const r = [d?.source_id, d?.sourceId].includes("dip") && lese(d)?.rede;
  return r && redeMitglied(r) ? { redeLautDIP: { redner: r.redner, mitgliedId: redeMitglied(r) } } : {};
}
function ueberweisungsbeleg(d) {
  const angaben = [d?.source_id, d?.sourceId].includes("dip") && quellenangaben(d);
  return angaben && angaben.ueberweisungLautDIP && angaben.dokumentdatum
    ? { ueberweisungLautDIP: { ...angaben.ueberweisungLautDIP, dokumentdatum: angaben.dokumentdatum } } : {};
}
// Die Überweisung an einen eigenen Ausschuss aus den Quellen einer Karte. Je Dokument zählt die
// jüngste. Tragen mehrere Dokumente verschiedene Überweisungen, ist „die Vorlage“ unbestimmt:
// Dann gibt es keine, außer alle nennen denselben eigenen Ausschuss und Tag.
function eigeneUeberweisungAusQuellen(quellen, profile, jetzt) {
  if (!profile) return null;
  const jeDokument = new Map();
  (quellen || []).forEach((q, index) => {
    const k = q?.ueberweisungLautDIP, dokument = q?.url || index;
    if (!k?.dokumentdatum || !Array.isArray(k.ausschuesse)) return;
    const u = abDokumentdatum(require("./dip-bezug").eigeneUeberweisung(k, profile, jetzt), k.dokumentdatum);
    jeDokument.set(dokument, [jeDokument.get(dokument), u].filter(Boolean).sort((a, b) => b.datum.localeCompare(a.datum))[0] || null);
  });
  const [erste, ...weitere] = jeDokument.values();
  return erste && weitere.every(u => u?.satz === erste.satz) ? erste : null;
}
// Genau ein eindeutiger Zeitpunkt, sonst null.
function abrufzeit(d) {
  const abrufe = [d.retrievedAt, d.retrieved_at].filter(v => v != null).map(publikationsdatum);
  return abrufe.length > 0 && abrufe.every(a => a && a.original.length > 10)
    && new Set(abrufe.map(a => a.iso)).size === 1 ? abrufe[0].iso : null;
}
function tagImFenster(d, tag, von, bis) {
  const F = require("./briefing-frische");
  const beginn = F.berlinZeitpunkt(tag, 0, 0)?.getTime();
  if (!Number.isFinite(beginn) || !Number.isFinite(von) || !Number.isFinite(bis) || beginn < von) return false;
  if (F.berlinTagVollImFenster(tag, von, bis)) return true;
  const am = Date.parse(abrufzeit(d) || "");
  return am >= beginn && am <= bis;
}
module.exports = { neu, neueRede, kennung, lese, diagnose, quellenangaben, auszugOhneMetadaten, publikationsfenster, ereignistag,
  neuErfasst, erfassungImFenster, eigeneUeberweisung, ueberweisungsbeleg, redebeleg, redeMitglied, eigeneUeberweisungAusQuellen,
  ausgabebeleg, fraktionsaktivitaet, fraktionsaktivitaetAusProjektion };

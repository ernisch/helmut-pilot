"use strict";

// Reiner Speicheradapter ohne Abhaengigkeit vom Abruf oder von Nutzerpfaden.
const uuid = value => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const MAX_LESESTAPEL = 48;
const lesbareDaten = data => data && typeof data === "object" && !Array.isArray(data);

// Eigene globale helmut_store Zeile je Dokument, Quellenstand und Verfahren.
// Kein Upsert, kein Blob Cache, keine lokale Ausweichablage, keine Retry Schleife.
// Auch bei verlorener Schreibantwort entscheidet ausschliesslich das Neu Lesen.
function erzeugeBelegspeicher({ request, storeId }) {
  if (typeof request !== "function" || typeof storeId !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(storeId)
    || storeId.includes("-p-")) throw new Error("artikelkontext-speicher-konfiguration");
  function id(key) {
    if (typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key)) throw new Error("artikelkontext-speicher-schluessel");
    return storeId + "-artikelkontext-" + key;
  }
  return {
    async lesen(key) {
      const rowId = id(key);
      const rows = await request(`/rest/v1/helmut_store?id=eq.${encodeURIComponent(rowId)}&select=id,data`);
      if (!Array.isArray(rows) || rows.length > 1 || (rows.length && (rows[0].id !== rowId
        || !lesbareDaten(rows[0].data)))) throw new Error("artikelkontext-speicher-leseantwort");
      return rows.length ? rows[0].data : null;
    },
    async leseStapel(keys, options) {
      if (keys.length > MAX_LESESTAPEL) throw new Error("artikelkontext-speicher-lesegrenze");
      if (!keys.length) return new Map();
      const ids = new Map(keys.map(key => [id(key), key]));
      const rows = await request(`/rest/v1/helmut_store?id=in.(${[...ids.keys()].join(",")})&select=id,data`, options);
      if (!Array.isArray(rows) || rows.some(row => !ids.has(row?.id))
        || new Set(rows.map(row => row.id)).size !== rows.length)
        throw new Error("artikelkontext-speicher-leseantwort");
      return new Map(rows.map(row => [ids.get(row.id),
        lesbareDaten(row.data) ? row.data : new Error("artikelkontext-speicher-leseantwort")]));
    },
    async reservieren(key, data) {
      if (data?.zustand !== "reserviert" || data.schluessel !== key || !uuid(data.versuchId)) throw new Error("artikelkontext-reservierung");
      await request("/rest/v1/helmut_store?select=id", { method: "POST", headers: { Prefer: "return=representation" },
        body: JSON.stringify({ id: id(key), data }) });
    },
    async rueckgabeVorAbruf(key, reservation) {
      if (reservation?.zustand !== "reserviert" || reservation.schluessel !== key || !uuid(reservation.versuchId))
        throw new Error("artikelkontext-rueckgabe");
      await request(`/rest/v1/helmut_store?id=eq.${encodeURIComponent(id(key))}`
        + `&data=eq.${encodeURIComponent(JSON.stringify(reservation))}&select=id`,
      { method: "DELETE", headers: { Prefer: "return=representation" } });
    },
    // Ein amtliches PDF war beim Versuch noch nicht veröffentlicht. Nur dieser bestätigte
    // Ausgang darf wieder geöffnet werden, und nur solange er unverändert gespeichert ist.
    async wiedervorlage(key, data) {
      if (data?.zustand !== "luecke" || data.reason !== require("./dip-volltext").NOCH_NICHT_DA || data.schluessel !== key
        || !uuid(data.versuchId)) throw new Error("artikelkontext-wiedervorlage");
      await request(`/rest/v1/helmut_store?id=eq.${encodeURIComponent(id(key))}`
        + `&data=eq.${encodeURIComponent(JSON.stringify(data))}&select=id`,
      { method: "DELETE", headers: { Prefer: "return=representation" } });
    },
    async abschliessen(key, versuchId, data) {
      if (!uuid(versuchId) || data?.versuchId !== versuchId || data.schluessel !== key
        || !["belegt", "luecke"].includes(data.zustand)) throw new Error("artikelkontext-abschluss");
      await request(`/rest/v1/helmut_store?id=eq.${encodeURIComponent(id(key))}`
        + `&data-%3E%3EversuchId=eq.${versuchId}&data-%3E%3Ezustand=eq.reserviert&select=id`,
      { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ data }) });
    }
  };
}

// Bündelt ausschließlich Lesewünsche des bestehenden beleggebundenen Lesers.
// Der Cache lebt nur innerhalb eines Berichts und hält auch bestätigte Fehlstellen.
function erzeugeStapelLeser(speicher, { deadlineAt, now = Date.now }) {
  const antworten = new Map(), wartend = new Map();
  let aktiv = false, vollstaendig = true;
  async function lesen() {
    while (wartend.size) {
      const stapel = [...wartend].slice(0, MAX_LESESTAPEL);
      for (const [key] of stapel) wartend.delete(key);
      try {
        const timeoutMs = Math.floor(deadlineAt - now());
        if (timeoutMs <= 0) throw new Error("artikelkontext-speicher-zeitbudget");
        const daten = await speicher.leseStapel(stapel.map(([key]) => key), { timeoutMs });
        if (now() >= deadlineAt) throw new Error("artikelkontext-speicher-zeitbudget");
        for (const [key, { resolve, reject }] of stapel) {
          const stand = daten.get(key);
          if (stand instanceof Error) {
            vollstaendig = false;
            reject(stand);
          } else resolve(stand ?? null);
        }
      } catch (error) {
        vollstaendig = false;
        for (const [, { reject }] of stapel) reject(error);
      }
    }
    aktiv = false;
  }
  return {
    get vollstaendig() { return vollstaendig; },
    lesen(key) {
      if (!antworten.has(key)) antworten.set(key, new Promise((resolve, reject) => wartend.set(key, { resolve, reject })));
      if (wartend.size && !aktiv) {
        aktiv = true;
        setImmediate(lesen);
      }
      return antworten.get(key);
    }
  };
}

const crypto = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const A = require("./artikelkontext");
const S = require("./artikelkontext-abrufschutz");
const W = require("./artikelkontext-wiedergewinnung");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const luecke = reason => ({ ok: false, reason });

const zeit = value => typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)
  && Number.isFinite(Date.parse(value));

function bestaetigterStand(doc, key, data) {
  if (!data || ![1, 2].includes(data.version) || data.schluessel !== key || !uuid(data.versuchId) || !zeit(data.reserviertAm)) {
    return luecke("belegstand-ungueltig");
  }
  const base = { version: data.version, schluessel: key, versuchId: data.versuchId, reserviertAm: data.reserviertAm, zustand: data.zustand };
  if (data.version === 2) {
    if (W.reparaturGueltig(doc, key, data.wiedergewinnung)
      && data.wiedergewinnung.original.gelesenAm <= data.reserviertAm) base.wiedergewinnung = data.wiedergewinnung;
    else if (data.zustand === "luecke" && W.technisch(data.reason) && W.pointerGueltig(doc, key, data.originalAntwort)
      && data.originalAntwort.gelesenAm >= data.reserviertAm) base.originalAntwort = data.originalAntwort;
    else return luecke("belegstand-ungueltig");
  }
  if (data.zustand === "reserviert" && isDeepStrictEqual(data, base)) return luecke("abruf-ausgang-offen");
  if (!zeit(data.abgeschlossenAm) || data.abgeschlossenAm < data.reserviertAm) return luecke("belegstand-ungueltig");
  base.abgeschlossenAm = data.abgeschlossenAm;
  if (base.originalAntwort && base.originalAntwort.gelesenAm > base.abgeschlossenAm) return luecke("belegstand-ungueltig");
  if (data.zustand === "luecke" && typeof data.reason === "string" && /^[a-z0-9-]{1,100}$/.test(data.reason)
    && isDeepStrictEqual(data, { ...base, reason: data.reason })) {
    // Der atomare Feed-Vertrag verlangt bestätigte Metadaten einer Direktantwort.
    const grund = data.version === 2 && data.reason === "amtliche-originalseite-ohne-datum"
      ? "amtliche-wiedergewinnung-ohne-datum" : data.reason;
    return luecke(grund);
  }
  if (data.zustand === "belegt") {
    try {
      const beleg = A.pruefeArtikelkontext([doc], data.beleg);
      const original = base.wiedergewinnung?.original;
      if (beleg.version === 2 && (original ? beleg.gelesenAm === original.gelesenAm
        && beleg.gewinnung?.antwortHash === original.antwortHash : beleg.gelesenAm >= data.reserviertAm)
        && beleg.gelesenAm <= data.abgeschlossenAm
        && isDeepStrictEqual(data, { ...base, beleg })) return { ok: true, beleg };
    } catch { /* Eine strukturell kaputte Ablage ist kein neuer Abrufauftrag. */ }
  }
  return luecke("belegstand-ungueltig");
}
// Derselbe Quellen-/Verfahrensschluessel fuer Beschaffung und reine Leser.
// Keine Abhaengigkeit vom Crawler oder dessen parlamentarischen Dispatchern.
function bereiteArtikelkontextVor(document, opts = {}) {
  if (require("./quellen-hinweis").istNurFeedDokument(document)) return luecke("quelle-nur-metadaten");
  // Vor erstem await festhalten. Ein Aufrufer darf nach der Reservierung weder
  // Quelle noch Artikelziel des laufenden Versuchs verschieben.
  let doc, key, host;
  try {
    doc = structuredClone(document);
    host = S.artikelHost(doc.url);
    const quellenHash = A.quellenstandHash(doc);
    // Nur die vorhandene Quellenbindung pruefen; dieser Platzhalter wird nie
    // gespeichert, zurueckgegeben oder in einen Prompt uebernommen.
    A.pruefeArtikelkontext([doc], { version: 1, herkunft: "manueller-originalvergleich", dokumentId: doc.id,
      quellenHash, artikelUrl: doc.url, artikelTitel: doc.title, absatzPosition: 1, text: "Strukturpruefung",
      gelesenAm: "2026-01-01T00:00:00.000Z" });
    key = hash(JSON.stringify([opts.kontext === "einstieg" ? "artikelkontext-einstieg-v2" : "artikelkontext-abruf-v1", doc.id, quellenHash]));
  } catch { return luecke("quelle-nicht-gebunden"); }
  const sicherheit = require("./sourceSafety").assessLink(doc.url);
  if (sicherheit.blocked || sicherheit.suspicious || sicherheit.shortener || sicherheit.aggregator)
    return luecke("quelle-nicht-zulaessig");
  return { ok: true, doc, key, host };
}
function pruefeBelegstand(doc, key, value, kontext) {
  const result = bestaetigterStand(doc, key, value);
  // Derselbe Reservierungsschluessel bleibt erhalten: ein alter Praefixbeleg
  // ist kein Auftrag fuer einen zweiten Original-GET desselben Quellenstands.
  // Amtliche PDF-Belege (Drucksachen, Plenarprotokolle, Sitzungsunterlagen)
  // sind vollstaendige Originaltexte und deshalb auch im Einstiegskontext gueltig.
  return result.ok && kontext === "einstieg" && !["artikel-einstieg-v2", "artikeltext-v3",
    "artikelabschnitte-v4", "bundestag-drucksache-pdf-v1"].includes(result.beleg.gewinnung?.verfahren)
    ? luecke("gewinnungsverfahren-abweichend") : result;
}
const PDF_REVISION2_GRUENDE = new Set(["gewinnung-ungueltig", "dip-volltext-auszug-zu-kurz"]);
const pdfSchluessel = (doc, version) => hash(JSON.stringify([
  `artikelkontext-pdf-v${version}`, doc.id, A.quellenstandHash(doc)
]));
// Die ersten PDF-Versuche konnten direkt unter dem Einstieg liegen. Für
// belegte Altfehler gilt dort dieselbe einmalige Revision wie im PDF-Folgepfad.
function amtsPdfFolgeschluessel(doc, key, stand, opts = {}) {
  if (opts.kontext !== "einstieg") return null;
  const grund = stand?.zustand === "luecke" ? bestaetigterStand(doc, key, stand).reason : null;
  const revidierbar = PDF_REVISION2_GRUENDE.has(grund);
  if (stand !== null && !(stand?.version === 1 && grund === "inhaltstyp") && !revidierbar) return null;
  try {
    return require("./dip-volltext").istErlaubt(doc?.url) ? pdfSchluessel(doc, 1) : null;
  } catch { return null; }
}
// REVISION 2 DES PDF-BELEGS (08.12.2026). Zwei Softwarefehler hatten amtliche PDFs als Negativbeleg
// im PDF-Folgeschluessel festgeschrieben: `gewinnung-ungueltig` (Blob-URL wurde von der Belegpruefung
// abgelehnt) und `dip-volltext-auszug-zu-kurz` (Listen-PDF ohne ganze Saetze). Beide sind behoben, der
// alte Negativbeleg wuerde aber ewig gelesen. Er bleibt UNVERAENDERT erhalten; fuer genau diese
// Artikelversion oeffnet sich genau EIN neuer Schluessel (v2). Dessen Ausgang gilt endgueltig:
// auch ein Negativbeleg dort oeffnet nichts weiter (die Pruefung liest nur den v1-Stand).
function amtsPdfRevision2Schluessel(doc, key, pdfStand, einstieg) {
  // Ein belegter Altfehler im Einstieg reicht nur bei fehlendem PDF-v1-Stand.
  // Ein vorhandener PDF-Stand entscheidet selbst über seine Wiederverwendung.
  const alt = pdfStand === null ? einstieg : { key, stand: pdfStand };
  if (alt?.stand?.zustand !== "luecke" || !PDF_REVISION2_GRUENDE.has(bestaetigterStand(doc, alt.key, alt.stand).reason)) return null;
  try {
    if (!require("./dip-volltext").istErlaubt(doc?.url) || key !== pdfSchluessel(doc, 1)) return null;
    return pdfSchluessel(doc, 2);
  } catch { return null; }
}
// Die Bundestags-Pressekorrektur vom 10.12. bindet die sichtbare amtliche
// Teilnehmerliste. Aeltere Negativbelege konnten kein HTML archivieren.
const BUNDESTAG_PRESSE_LISTENKORREKTUR = Date.parse("2026-12-10T11:32:01Z");
const BUNDESTAG_PRESSE = /^https:\/\/(?:www\.)?bundestag\.de\/presse\/pressemitteilungen\/\d{4}\/pm-[a-z0-9-]+-\d+$/;

// Genau eine globale Layoutrevision derselben Artikelversion. Ein neuer
// Originalabruf ist nur fuer den bestaetigten alten Bundestags-Pressefall zulaessig.
function bereiteQuellenlayoutFolge(vorbereitet, stand, opts = {}) {
  const L = require("./artikelkontext-quellenlayout");
  if (opts.kontext !== "einstieg" || stand?.version !== 1 || stand.zustand !== "luecke") return null;
  const { doc } = vorbereitet;
  const grund = pruefeBelegstand(doc, vorbereitet.key, stand, opts.kontext).reason;
  const abrufErlaubt = grund === "zwischenkontext-ungueltig"
    && doc.source_id === "bundestag" && doc.source_name === "Bundestag" && doc.link_type === "direct"
    && BUNDESTAG_PRESSE.test(doc.url) && Date.parse(stand.abgeschlossenAm) < BUNDESTAG_PRESSE_LISTENKORREKTUR;
  if (!abrufErlaubt && (grund !== L.NEGATIVGRUND || !L.kennung(doc.url))) return null;
  return { ...vorbereitet, key: hash(JSON.stringify([
    "artikelkontext-quellenlayout-v1", vorbereitet.doc.id, A.quellenstandHash(vorbereitet.doc)
  ])), abrufErlaubt };
}
async function leseAktuellenArtikelstand(document, opts = {}, deps = {}) {
  const vorbereitet = bereiteArtikelkontextVor(document, opts);
  if (!vorbereitet.ok) return { ergebnis: vorbereitet };
  const { doc } = vorbereitet; let key = vorbereitet.key;
  let speicher;
  try { speicher = deps.speicher || require("./storage").artikelkontextSpeicher(); }
  catch { return { ergebnis: luecke("belegspeicher-nicht-verfuegbar") }; }
  if (typeof speicher?.lesen !== "function") return { ergebnis: luecke("belegspeicher-nicht-verfuegbar") };
  let stand;
  try { stand = await speicher.lesen(key); } catch { return { ergebnis: luecke("belegstand-nicht-lesbar") }; }
  const folge = bereiteQuellenlayoutFolge(vorbereitet, stand, opts);
  if (folge) {
    key = folge.key;
    try { stand = await speicher.lesen(key); } catch { return { ergebnis: luecke("belegstand-nicht-lesbar") }; }
    if (stand === null) return { doc, key, stand, vorhanden: true, layoutFolgeAbruf: folge.abrufErlaubt,
      ergebnis: luecke("quellenlayout-folge-fehlt") };
  }
  // Nur Lesen: ein im Einstieg gewonnener amtlicher PDF-Beleg wird auch dann
  // gefunden, wenn der alte Negativbeleg unveraendert bleibt. Kein Abruf hier.
  const pdfFolge = amtsPdfFolgeschluessel(doc, key, stand, opts);
  if (pdfFolge) {
    let pdfStand;
    try { pdfStand = await speicher.lesen(pdfFolge); } catch { return { ergebnis: luecke("belegstand-nicht-lesbar") }; }
    const rev2 = amtsPdfRevision2Schluessel(doc, pdfFolge, pdfStand, { key, stand });
    if (rev2) {
      let rev2Stand;
      try { rev2Stand = await speicher.lesen(rev2); } catch { return { ergebnis: luecke("belegstand-nicht-lesbar") }; }
      if (rev2Stand !== null) {
        const rev2Ergebnis = pruefeBelegstand(doc, rev2, rev2Stand, opts.kontext);
        return { doc, key: rev2, stand: rev2Stand, vorhanden: true, ergebnis: rev2Ergebnis };
      }
    } else if (pdfStand !== null) {
      const pdfErgebnis = pruefeBelegstand(doc, pdfFolge, pdfStand, opts.kontext);
      return { doc, key: pdfFolge, stand: pdfStand, vorhanden: true, ergebnis: pdfErgebnis };
    }
  }
  const ergebnis = stand === null ? luecke("beleg-fehlt") : pruefeBelegstand(doc, key, stand, opts.kontext);
  if (!ergebnis.ok && opts.kontext === "einstieg") {
    const repair = await (deps.wiedergewinnung || W.standard).lese({ doc, key, stand, speicher, pruefe: pruefeBelegstand });
    if (repair) return { doc, vorhanden: true, ...repair };
  }
  return { doc, key, stand, vorhanden: stand !== null, ergebnis };
}
async function leseArtikelkontextStand(document, opts = {}, deps = {}) {
  return (await leseAktuellenArtikelstand(document, opts, deps)).ergebnis;
}
async function leseArtikelkontext(document, deps = {}) {
  let result = await leseArtikelkontextStand(document, {}, deps);
  if (!result.ok) result = await leseArtikelkontextStand(document, { kontext: "einstieg" }, deps);
  return result;
}

module.exports = { erzeugeBelegspeicher, erzeugeStapelLeser, uuid, bereiteArtikelkontextVor, pruefeBelegstand,
  amtsPdfFolgeschluessel, amtsPdfRevision2Schluessel, bereiteQuellenlayoutFolge, leseAktuellenArtikelstand, leseArtikelkontextStand, leseArtikelkontext };

"use strict";
// Datensparsamkeit: leert gespeicherte Textauszüge von Anbietern ohne dokumentierte Textfreigabe. Es gilt dieselbe Regel wie
// beim Abruf (`quellenrechte.js`) und bei der Anzeige (`quellenrechte-anzeige.js`); hier steht keine eigene Anbieterliste.
//
//   dokumente      : `raw_documents.summary` wird leer. Zeile, Überschrift, Datum, Link, Quelle und Verknüpfungen bleiben.
//   fassungen      : Archivkopien derselben Beiträge. Ihr Schlüssel ist der Hash ihres Inhalts, deshalb lassen sie sich nicht
//                    leeren, nur löschen. Kopien, an die ein Vorgang fest gebunden ist, bleiben und werden gezählt.
//   artikelkontext : gespeicherte Artikeltexte derselben Beiträge, ebenfalls nur als ganze Zeile löschbar.
//   briefings, zwischenspeicher, vorgaenge (nur zählen) : siehe textauszuege-ausgaben.js
//
// Ohne `schreiben` wird nur gezählt. Ein geleerter Text ist NICHT wiederherstellbar; es entsteht bewusst keine Kopie.
// Außer bei `briefings` werden nur gemeinsame Zeilen ohne Mandatsbezug gelesen und geschrieben. Berichte enthalten nur Zahlen.
const Q = require("./quellenrechte");
const { beitragsrecht, freieDatenquelle } = require("./quellenrechte-anzeige");

const BEREICHE = Object.freeze(["dokumente", "fassungen", "artikelkontext", "briefings", "zwischenspeicher", "vorgaenge"]);
const NUR_ZAEHLEN = Object.freeze(["vorgaenge"]), AUFGESCHLUESSELT = Object.freeze(["dokumente", "fassungen", "zwischenspeicher"]);
// Zusätzliche Zahlen der Bereiche aus textauszuege-ausgaben.js.
const ZUSATZ = { briefings: { auszuege: 0, nochAnzeigbar: 0 }, zwischenspeicher: {}, vorgaenge: { wortgleich: 0, gleicherAnfang: 0, inAnzeige: 0 } };
const SEITE = 100, LANGER_TEXT = 240, MAX_SCHREIBEN = 1000, TEXTBEDINGUNG_MAX = 300;
const DOK_ID = /^rd-[a-f0-9]{64}$/;
const STAND = ["url", "canonical_url", "source_id", "title", "published_at", "retrieved_at", "content_hash", "content_fingerprint"];
const inFilter = ids => `in.(${ids.map(id => '"' + id + '"').join(",")})`;
const gruppen = (liste, n) => Array.from({ length: Math.ceil(liste.length / n) }, (_, i) => liste.slice(i * n, (i + 1) * n));

// Würde der heutige Abruf über diese Katalogquelle den Text mitspeichern? GDELT liefert nie Text.
function abrufMitText(sourceId, url) {
  const quelle = sourceId && require("./sources").v1Sources.find(q => q.id === sourceId);
  return Boolean(quelle) && !require("./gdelt-suche").beruehrtGdelt(quelle) && Q.quelleGesperrt(quelle) === null
    && Q.recht(quelle.rssUrl || quelle.url).nutzung === "frei" && !Q.nurTitel(quelle, url);
}
// Warum der Text bleibt, oder "leeren". Ein Beitrag kann über mehrere Wege gefunden worden sein: EIN freier Weg genügt.
// `artikelseite`: Der Text stammt von der verlinkten Seite, nicht aus den Daten der Quelle.
function urteil(doc, funde = [], { artikelseite = false } = {}) {
  const url = doc.url || doc.canonical_url || doc.originalUrl || null;
  const wege = [{ source_id: doc.source_id, url }, ...funde.map(f => ({ source_id: f.source_id, url: f.original_url || url }))];
  // Sitzungstermine und Tagesordnungspunkte sind Tatsachen aus der Terminquelle.
  if (wege.some(w => require("./quellen-bundestag-termine").QUELLEN.some(q => q.id === w.source_id))) return "fakten";
  if (!url) return "ohneAdresse";
  // Beispielmeldungen mit reservierter Adresse (RFC 2606) sind eigene Texte, keine fremden.
  if (/^https?:\/\/(?:[^/?#@]+\.)?example(?::\d+)?(?:[/?#]|$)/i.test(url)) return "freigegeben";
  if (beitragsrecht({ url: doc.url || url, canonical_url: doc.canonical_url, source_id: doc.source_id }) === "frei") return "freigegeben";
  if (wege.slice(1).some(w => beitragsrecht(w) === "frei")) return "freieFundstelle";
  if (!artikelseite && wege.some(w => freieDatenquelle(w.source_id))) return "freieDaten";
  return wege.some(w => abrufMitText(w.source_id, w.url)) ? "freierAbrufweg" : "leeren";
}

const leererBericht = () => ({ gelesen: 0, freigegeben: 0, freieFundstelle: 0, freieDaten: 0, freierAbrufweg: 0, fakten: 0, ohneAdresse: 0,
  offenerAuftrag: 0, gebunden: 0, betroffen: 0, betroffenLang: 0, geschrieben: 0, konflikte: 0, nichtMehrErreicht: 0 });

// Mit einer leeren oder abgeschnittenen Rechteliste gälte fast alles als nicht freigegeben. Dann wird gar nichts beurteilt.
const MINDESTENS = Object.freeze({ eintraege: 50, frei: 15, freieQuellen: 5 });
function pruefeRechteliste(liste = Q.RECHTE, quellen = require("./sources").v1Sources) {
  const eintraege = Object.entries(liste || {}), frei = eintraege.filter(([, r]) => r[0] === "frei");
  if (eintraege.length < MINDESTENS.eintraege || frei.length < MINDESTENS.frei
    || frei.some(([adresse, [, , muster]]) => !muster && Q.recht("https://" + adresse).nutzung !== "frei")
    || (quellen || []).filter(q => Q.recht(q.rssUrl || q.url).nutzung === "frei").length < MINDESTENS.freieQuellen) throw Error("textauszuege-rechteliste-unplausibel");
}

// Aufschlüsselung des Probelaufs zum Nachprüfen: Quellenkennung und Rechnername, nur Anzahlen, keine Titel und keine Texte.
const GRUPPEN_MAX = 60;
function aufschluesselung() {
  const je = new Map(), rechner = url => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "Adresse ungültig"; } };
  return {
    merke({ source_id, url, canonical_url }) {
      const hosts = [...new Set([url, canonical_url].filter(Boolean).map(rechner))].join(" + ") || "ohne Adresse";
      // Die Kennung einer Personensuche enthält die Kennung des Mandats. Sie gehört nicht in einen Bericht.
      const id = /-news(?:-|$)/.test(source_id || "") ? "Personensuche" : source_id ? String(source_id).replace(/[^\w.:-]/g, "_").slice(0, 80) : "ohne Quelle";
      const name = `${id} | ${hosts.slice(0, 120)}`;
      je.set(name, (je.get(name) || 0) + 1);
    },
    zeilen() {
      const alle = [...je].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)), zeigen = alle.length > GRUPPEN_MAX ? GRUPPEN_MAX - 1 : alle.length;
      const rest = alle.slice(zeigen);
      return Object.fromEntries([...alle.slice(0, zeigen), ...(rest.length ? [[`weitere ${rest.length} Gruppen`, rest.reduce((n, [, z]) => n + z, 0)]] : [])]);
    }
  };
}

function pruefeListe(rows, grund) {
  if (!Array.isArray(rows)) throw Error(grund);
  return rows;
}
// Seitenweise nach Kennung, damit weder Versatz noch gleichzeitige Änderungen Zeilen verschlucken.
async function* seiten(request, tabelle, filter, { ab = "", praefix = "" } = {}) {
  for (let zuletzt = ab; ;) {
    const query = new URLSearchParams({ ...filter, order: "id.asc", limit: String(SEITE) });
    query.append("id", "gt." + zuletzt);
    if (praefix) query.append("id", `like.${praefix}*`);
    const rows = pruefeListe(await request(`/rest/v1/${tabelle}?${query}`), "textauszuege-leseantwort");
    if (rows.length > SEITE || rows.some((r, i) => typeof r?.id !== "string" || !r.id.startsWith(praefix) || (i && r.id === rows[i - 1].id))) throw Error("textauszuege-leseantwort");
    if (!rows.length) return;
    yield rows;
    if (rows.length < SEITE) return;
    zuletzt = rows[rows.length - 1].id;
  }
}
// Beiträge in offenen Aufträgen bleiben unberührt: Ein laufender Auftrag ist an seinen Stand gebunden.
async function offeneDokumente(request) {
  const ids = new Set();
  for await (const rows of seiten(request, "helmut_jobs", { select: "id,dokumentIds:payload->dokumentIds",
    status: "in.(wartend,laeuft)", "payload->dokumentIds": "not.is.null" }, { ab: "00000000-0000-0000-0000-000000000000" }))
    for (const r of rows) for (const id of Array.isArray(r.dokumentIds) ? r.dokumentIds : []) ids.add(id);
  return ids;
}
async function fundeJe(request, ids) {
  const je = new Map();
  const { leseFundstellen } = require("./quellen-inhaltsversorgung-anschluss");
  for (const teil of gruppen([...new Set(ids)].filter(id => DOK_ID.test(id)), 50))
    for (const f of await leseFundstellen(teil, request)) je.set(f.raw_document_id, [...(je.get(f.raw_document_id) || []), f]);
  return je;
}

// ── Bereiche ───────────────────────────────────────────────────────────────────
// Jeder Bereich liefert Einträge { id, dokumentId, doc, laenge } und weiß, wie genau dieser gelesene Stand bedingt geändert wird.
const textBedingung = text => encodeURIComponent(text).length <= 2000 ? "eq." + text
  // Lange Texte sprengen die Adresse. Anfang und Ende genügen zusammen mit Kennung und Abrufzeit. `_` steht für ein beliebiges Zeichen.
  : "like." + [text.slice(0, TEXTBEDINGUNG_MAX), text.slice(-TEXTBEDINGUNG_MAX)].map(t => t.replace(/[\\*%]/g, "_")).join("*");

const WERKE = {
  dokumente: {
    async *lies(request) {
      for await (const rows of seiten(request, "raw_documents", { select: ["id", ...STAND, "summary", "originalUrl:raw->>originalUrl"].join(","), summary: "neq." }))
        yield rows.map(r => ({ id: r.id, dokumentId: r.id, doc: r, laenge: r.summary.length }));
    },
    async schreibe(request, { id, doc }) {
      const query = new URLSearchParams({ id: "eq." + id, select: ["id", ...STAND, "summary"].join(",") });
      for (const k of STAND) query.set(k, doc[k] == null ? "is.null" : "eq." + doc[k]);
      query.set("summary", textBedingung(doc.summary));
      const rows = pruefeListe(await request("/rest/v1/raw_documents?" + query, { method: "PATCH", headers: { Prefer: "return=representation" },
        body: JSON.stringify({ summary: null }) }), "textauszuege-schreibantwort");
      if (!rows.length) return "konflikt"; // Zwischenzeitlich geändert: Der nächste Lauf liest den neuen Stand.
      if (rows.length !== 1 || rows[0].id !== id || rows[0].summary !== null) throw Error("textauszuege-stand-abweichend");
      return "geschrieben"; // Ab hier ist der Text weg und zählt. Ob sonst alles gleich blieb, prüft die Gegenprobe.
    },
    // Gegenprobe gegen die Datenbank: Alle Zeilen sind noch da, unverändert und ohne Text.
    async pruefe(request, eintraege) {
      const rows = pruefeListe(await request("/rest/v1/raw_documents?" + new URLSearchParams({ id: inFilter(eintraege.map(e => e.id)),
        select: ["id", ...STAND, "summary"].join(","), limit: String(SEITE) })), "textauszuege-leseantwort");
      const je = new Map(rows.map(r => [r.id, r]));
      if (eintraege.some(({ id, doc }) => !je.has(id) || je.get(id).summary !== null || STAND.some(k => je.get(id)[k] !== doc[k])))
        throw Error("textauszuege-gegenprobe-abweichend");
    }
  },
  fassungen: {
    async *lies(request, storeId) {
      const f = k => `data->dokument->>${k}`;
      for await (const rows of seiten(request, "helmut_store", { select: `id,dokumentId:${f("id")},url:${f("url")},canonical_url:${f("canonical_url")},`
        + `source_id:${f("source_id")},originalUrl:data->dokument->raw->>originalUrl,summary:${f("summary")}`, [f("summary")]: "neq." }, bereichsgrenze(storeId, "rohstand"))) {
        const gebunden = new Set(pruefeListe(await request("/rest/v1/helmut_ko_quellenfassungen?" + new URLSearchParams({
          raw_source_version_id: inFilter(rows.map(r => r.id)), select: "raw_source_version_id", limit: "1000" })), "textauszuege-leseantwort").map(r => r.raw_source_version_id));
        yield rows.map(r => ({ id: r.id, dokumentId: r.dokumentId, doc: r, laenge: r.summary.length, gebunden: gebunden.has(r.id) }));
      }
    },
    schreibe: (request, e) => loescheZeile(request, e, "data->dokument->>id"), pruefe: pruefeGeloescht
  },
  artikelkontext: {
    async *lies(request, storeId) {
      for (const art of ["beleg", "original"]) {
        for await (const rows of seiten(request, "helmut_store", { select: `id,dokumentId:data->${art}->>dokumentId,finalUrl:data->${art}->>finalUrl`,
          [`data->${art}->>dokumentId`]: "like.rd-*" }, bereichsgrenze(storeId, "artikelkontext"))) {
          const je = new Map(pruefeListe(await request("/rest/v1/raw_documents?" + new URLSearchParams({ id: inFilter([...new Set(rows.map(r => r.dokumentId))]),
            select: "id,url,canonical_url,source_id", limit: String(SEITE) })), "textauszuege-leseantwort").map(r => [r.id, r]));
          // Ohne Beitrag entscheidet die gelesene Adresse. Dieser Bereich enthält immer ganze Artikeltexte.
          yield rows.map(r => ({ id: r.id, dokumentId: r.dokumentId, art, doc: je.get(r.dokumentId) || { url: r.finalUrl }, artikelseite: true, laenge: LANGER_TEXT + 1 }));
        }
      }
    },
    schreibe: (request, e) => loescheZeile(request, e, `data->${e.art}->>dokumentId`), pruefe: pruefeGeloescht
  }
};
// Nur der eigene gemeinsame Speicher. Mandatszeilen (`-p-`) haben ein anderes Präfix und werden nie gelesen.
const bereichsgrenze = (storeId, name) => ({ praefix: `${storeId}-${name}-` });
async function loescheZeile(request, { id, dokumentId }, feld) {
  try {
    const rows = pruefeListe(await request("/rest/v1/helmut_store?" + new URLSearchParams({ id: "eq." + id, [feld]: "eq." + dokumentId, select: "id" }),
      { method: "DELETE", headers: { Prefer: "return=representation" } }), "textauszuege-schreibantwort");
    if (rows.length > 1 || (rows.length && rows[0].id !== id)) throw Error("textauszuege-stand-abweichend");
    return rows.length ? "geschrieben" : "konflikt";
  } catch (error) {
    if (/\(409\)/.test(error?.message || "")) return "gebunden"; // Inzwischen an einen Vorgang gebunden: Die Datenbank schützt die Zeile.
    throw error;
  }
}
async function pruefeGeloescht(request, eintraege) {
  const rows = pruefeListe(await request("/rest/v1/helmut_store?" + new URLSearchParams({ id: inFilter(eintraege.map(e => e.id)), select: "id", limit: "1" })), "textauszuege-leseantwort");
  if (rows.length) throw Error("textauszuege-gegenprobe-abweichend");
}

// Ein Lauf über einen Bereich. `max` begrenzt die Schreibvorgänge; ein weiterer Lauf setzt fort, weil Erledigtes nicht mehr gelesen wird.
async function fuehreAus({ bereich = "dokumente", schreiben = false, max = MAX_SCHREIBEN, block = 25, storeId = "main", now }, { request, storage = null }) {
  const werk = Object.hasOwn(WERKE, bereich) && WERKE[bereich], zusatz = Object.hasOwn(ZUSATZ, bereich) && ZUSATZ[bereich];
  if (!werk && !zusatz) throw Error("textauszuege-bereich-unbekannt");
  if (!Number.isSafeInteger(max) || max < 1 || max > MAX_SCHREIBEN || !Number.isSafeInteger(block) || block < 1 || block > SEITE) throw Error("textauszuege-grenze-ungueltig");
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(storeId) || storeId.includes("-p-")) throw Error("textauszuege-speicher-ungueltig");
  if (schreiben && NUR_ZAEHLEN.includes(bereich)) throw Error("textauszuege-bereich-nur-zaehlen");
  pruefeRechteliste();
  const zahl = { ...leererBericht(), ...zusatz }, gesehen = new Set();
  const gruppe = !schreiben && AUFGESCHLUESSELT.includes(bereich) ? aufschluesselung() : null;
  const bericht = fertig => ({ bereich, schreiben, fertig, ...zahl, ...(gruppe ? { aufschluesselung: gruppe.zeilen() } : {}) });
  try {
    if (zusatz) {
      await require("./textauszuege-ausgaben")[bereich]({ schreiben, max, now }, { request, storage, zahl, gruppe, urteil, fundeJe, gruppen, seiten, inFilter, liste: pruefeListe });
      return bericht(!schreiben || zahl.konflikte + zahl.nichtMehrErreicht === 0);
    }
    const offen = await offeneDokumente(request);
    for await (const seite of werk.lies(request, storeId)) {
      const eintraege = seite.filter(e => !gesehen.has(e.id) && gesehen.add(e.id));
      const funde = await fundeJe(request, eintraege.map(e => e.dokumentId)), ziele = [];
      for (const e of eintraege) {
        zahl.gelesen++;
        let grund = urteil(e.doc, funde.get(e.dokumentId), e);
        if (grund === "leeren") grund = offen.has(e.dokumentId) ? "offenerAuftrag" : e.gebunden ? "gebunden" : "betroffen";
        zahl[grund]++;
        if (grund !== "betroffen") continue;
        if (e.laenge > LANGER_TEXT) zahl.betroffenLang++;
        gruppe?.merke(e.doc);
        ziele.push(e);
      }
      if (!schreiben) continue;
      for (const teil of gruppen(ziele, block)) {
        const erledigt = [];
        // Direkt vor dem Schreiben noch einmal: Ein gleichzeitiger Abruf kann inzwischen einen freien Weg ergänzt haben.
        const jetzt = zahl.geschrieben < max ? await fundeJe(request, teil.map(e => e.dokumentId)) : funde;
        for (const e of teil) {
          if (zahl.geschrieben >= max) { zahl.nichtMehrErreicht++; continue; }
          const neu = urteil(e.doc, jetzt.get(e.dokumentId), e);
          if (neu !== "leeren") { zahl[neu]++; zahl.betroffen--; if (e.laenge > LANGER_TEXT) zahl.betroffenLang--; continue; }
          const ergebnis = await werk.schreibe(request, e);
          if (ergebnis === "geschrieben") { zahl.geschrieben++; erledigt.push(e); }
          else zahl[ergebnis === "gebunden" ? "gebunden" : "konflikte"]++;
        }
        if (erledigt.length) await werk.pruefe(request, erledigt);
      }
      if (zahl.geschrieben >= max) return bericht(false);
    }
  } catch (error) {
    // Was bis hier geschrieben wurde, steht in der Datenbank. Der Aufrufer meldet beides.
    error.bericht = bericht(false);
    throw error;
  }
  return bericht(!schreiben || zahl.konflikte + zahl.nichtMehrErreicht === 0);
}

module.exports = { BEREICHE, NUR_ZAEHLEN, MAX_SCHREIBEN, urteil, pruefeRechteliste, aufschluesselung, fuehreAus };

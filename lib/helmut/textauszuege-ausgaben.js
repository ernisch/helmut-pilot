"use strict";
// Weitere Bereiche von `textauszuege-leeren.js`: gespeicherte Ausgaben, Zwischenspeicher und Vorgänge. Entscheidung, Grenzen
// und Bericht kommen von dort.
//
//   briefings       : Textkopien an den Quellen alter Tagespakete und Lagen, je Mandat. Überschrift, Datum, Link und Helmuts
//                     eigene Texte bleiben. Prüfsummen werden neu gebildet, die Morgenquittung bleibt über den alten Hash gebunden.
//                     Was die App noch zeigen kann (heute und zwei Vortage), wird nie angefasst.
//   zwischenspeicher: `rawItems` im gemeinsamen Hauptspeicher, nur über dessen vorhandenes Compare-and-Set.
//   vorgaenge       : zählt nur, wo ein Vorgang einen gespeicherten Auszug wörtlich enthält.
const { isDeepStrictEqual: gleich } = require("node:util");
const Q = require("./quellenrechte"), Rechte = require("./quellenrechte-anzeige");
const B = require("./briefing-speicher"), E = require("./lage-quellenbeleg"), F = require("./briefing-frische");

const SLOTS = Object.freeze(["mandatsbriefing", "lage", "lage-teilstand"]), ANZEIGE_VORTAGE = 2, LANG = 240;
// Kopien des Originaltexts an einem Quellenobjekt. Karten (mit Vorgang oder Quellenliste) tragen eigene Texte und bleiben.
const TEXTFELDER = ["summary", "excerpt", "auszug", "artikelkontext", "content", "quellenabschnitt"];
// Amtliche Tatsachen haben einen eigenen, geprüften Leseweg. Die Vorgängerkette wird je Fassung bearbeitet.
const AUSGENOMMEN = new Set(["parlamentsBelege", "parlamentsOriginalbelege", "parlamentsKontext", "dipBeratungsstaende",
  "terminOriginal", "naechsterTermin", "amtlicheQuellenbelege", "sourceNotice", "versorgung", "vorherigerStand"]);
const objekt = v => v && typeof v === "object" && !Array.isArray(v);
const normal = v => String(v || "").replace(/\s+/g, " ").trim();
const laenge = v => typeof v === "string" ? v.length : JSON.stringify(v).length;

function* stellen(v, gepinnt = false) {
  if (Array.isArray(v)) { for (const x of v) yield* stellen(x, gepinnt); return; }
  if (!objekt(v)) return;
  // Eine Ereignisprojektion ist auf den genauen Wortlaut ihrer Quellen gepinnt. Ohne ihn verwirft der Leser die ganze Ausgabe.
  gepinnt ||= Boolean(v.ereignisUrspruenge);
  const url = v.url || v.canonical_url;
  if (typeof url === "string" && url && !v.vorgangId && !v.vorgang_id && !Array.isArray(v.sources) && !/^vg-/.test(v.id || "")) {
    const felder = TEXTFELDER.filter(f => v[f]);
    // Der Beleg eines Tagesanlasses zitiert den Satz aus seinem Dokument.
    if (typeof v.text === "string" && v.text && v.documentId) felder.push("text");
    if (felder.length) yield { wert: v, felder, gepinnt, url, source_id: v.source_id ?? v.sourceId ?? v.sourceNotice?.sourceId ?? null };
  }
  for (const [k, x] of Object.entries(v)) if (!AUSGENOMMEN.has(k)) yield* stellen(x, gepinnt);
}
const inhaltsteile = zeile => zeile.slot === B.SLOT ? [zeile.payload.briefing, zeile.payload.lage, zeile.payload.lageAnsicht] : [zeile.payload];
function* fassungen(zeile) {
  for (let z = zeile; objekt(z?.payload); z = z.payload.vorherigerStand) yield z;
}

// Leert eine Fassung im Speicher. Nur eine vorher gültige Prüfsumme wird neu gebildet; eine ungültige bleibt ungültig.
function leereFassung(zeile, leeren) {
  const p = zeile.payload, paket = zeile.slot === B.SLOT, lage = paket ? p.lage : p, T = require("./tagespaket-auslieferung");
  const ziele = inhaltsteile(zeile).flatMap(t => [...stellen(t)]).filter(s => !s.gepinnt && leeren(s));
  if (!ziele.length) return 0;
  const ohneHash = ({ inhaltHash: _, ...rest }) => rest;
  const vorher = { briefingHash: paket ? B.hash(p.briefing) : null, paketHash: p.inhaltHash, lageHash: lage?.quellenHash };
  const gueltig = { inhalt: paket ? p.inhaltHash === B.inhaltHash(p) : Boolean(p.inhaltHash) && p.inhaltHash === B.hash(ohneHash(p)),
    lage: Array.isArray(lage?.quellen) && lage.quellenHash === E.hashEingabe(lage.quellen),
    stand: paket && objekt(p.quellenStand) && gleich(p.quellenStand, T.quellenStand(p, p.quellenStand.sicherheitsHash)) };
  let felder = 0;
  const geleert = new Map();
  for (const { wert, felder: namen } of ziele) {
    for (const f of namen) { wert[f] = typeof wert[f] === "string" ? "" : null; felder++; }
    if (wert.quelle_id) { wert.textGeleert = true; geleert.set(wert.quelle_id, normal(wert.titel)); }
  }
  // Die Belegstelle eines Lageabsatzes ist ein Zitat aus dem Auszug. Steht sie in der Überschrift, bleibt sie.
  for (const absatz of Array.isArray(lage?.paragraphs) ? lage.paragraphs : []) for (const b of absatz?.belegstellen || [])
    if (b?.text && geleert.has(b.quelle_id) && !geleert.get(b.quelle_id).includes(normal(b.text))) { b.text = ""; felder++; }
  if (gueltig.lage) {
    lage.quellenHash = E.hashEingabe(lage.quellen);
    const bindung = paket && p.lageAnsicht?.quellenBindung;
    if (bindung && bindung.quellenHash === vorher.lageHash) bindung.quellenHash = lage.quellenHash;
  }
  if (gueltig.stand) p.quellenStand = T.quellenStand(p, p.quellenStand.sicherheitsHash);
  if (gueltig.inhalt) p.inhaltHash = paket ? B.inhaltHash(p) : B.hash(ohneHash(p));
  // Die Morgenquittung nennt den Hash der ausgegebenen Fassung. `briefing-ausgabebeleg.js` liest ihn hier nach.
  if (paket && gueltig.inhalt && objekt(p.pruefung) && !p.pruefung.textauszuegeGeleert)
    p.pruefung.textauszuegeGeleert = { version: 1, briefingHash: vorher.briefingHash, paketHash: vorher.paketHash };
  return felder;
}

// Entscheidung je Adresse, dieselbe wie für die Beiträge selbst: mit Quellenkennung und allen Fundwegen aus der Datenbank.
function adressurteile({ request, urteil, fundeJe, gruppen, liste }) {
  const je = new Map(), schluessel = q => JSON.stringify([q.url, q.source_id || null]), wert = url => '"' + url.replace(/["\\]/g, "\\$&") + '"';
  async function lade(quellen) {
    const neu = new Map();
    for (const q of quellen) if (!je.has(schluessel(q))) neu.set(q.url, [...(neu.get(q.url) || []), q]);
    for (const teil of gruppen([...neu.keys()], 15)) {
      const docs = new Map();
      for (const feld of ["url", "canonical_url"]) {
        const rows = liste(await request("/rest/v1/raw_documents?" + new URLSearchParams({ [feld]: `in.(${teil.map(wert).join(",")})`,
          select: "id,url,canonical_url,source_id,originalUrl:raw->>originalUrl", limit: "500" })), "textauszuege-leseantwort");
        if (rows.length >= 500) throw Error("textauszuege-leseantwort");
        for (const r of rows) docs.set(r.id, r);
      }
      const funde = await fundeJe(request, [...docs.keys()]);
      for (const url of teil) {
        const gruende = [...docs.values()].filter(d => d.url === url || d.canonical_url === url).map(d => urteil(d, funde.get(d.id)));
        for (const q of neu.get(url)) {
          // Ohne Beitrag und ohne Quellenkennung ist bei einer Lizenz mit Vermerk der Weg unbekannt. Dann bleibt der Text.
          const eigen = q.source_id || !gruende.length ? [!q.source_id && Q.recht(url).nurMitVermerk ? "herkunftOffen" : urteil({ url, source_id: q.source_id })] : [];
          je.set(schluessel(q), [...gruende, ...eigen].find(g => g !== "leeren") || "leeren");
        }
      }
    }
  }
  return { lade, leeren: s => je.get(schluessel(s)) === "leeren" };
}

const marke = zeile => zeile.slot === "lage" ? "quellenHash" : "inhaltHash";
async function briefings({ schreiben, max, now = new Date() }, { request, storage, zahl, ...hilfe }) {
  const urteile = adressurteile({ request, ...hilfe });
  const grenze = F.berlinZeitpunkt(F.berlinTagVerschieben(F.berlinTagKey(now), -ANZEIGE_VORTAGE), 0, 0).toISOString();
  for await (const mandate of hilfe.seiten(request, "profiles", { select: "id" })) for (const { id: mandat } of mandate) {
    const userId = storage.assertTenant(mandat, "textauszuegeLeeren");
    const lese = query => storage.tenantRequest("/rest/v1/briefings?" + new URLSearchParams({ user_id: "eq." + userId, slot: `in.(${SLOTS.join(",")})`, ...query }), userId);
    const pruefe = rows => storage.assertTenantRows(hilfe.liste(rows, "textauszuege-leseantwort"), "textauszuegeLeeren", userId);
    const juenger = await lese({ generated_at: "gte." + grenze, select: "id,user_id", limit: "1000" }); pruefe(juenger); zahl.nochAnzeigbar += juenger.length;
    const ids = []; // Erst nur Kennungen: Eine Zeile kann mehrere Megabyte groß sein.
    for (let ab = ""; ;) {
      const rows = await lese({ generated_at: "lt." + grenze, id: "gt." + ab, select: "id,user_id", order: "id.asc", limit: "100" }); pruefe(rows);
      ids.push(...rows.map(r => r.id)); if (rows.length < 100) break; ab = rows[rows.length - 1].id;
    }
    for (const id of ids) {
      const rows = await lese({ id: "eq." + id, select: "id,user_id,slot,generated_at,payload", limit: "1" }); pruefe(rows);
      const zeile = rows[0];
      if (!zeile || !objekt(zeile.payload)) continue;
      zahl.gelesen++;
      const alle = [...fassungen(zeile)].flatMap(z => inhaltsteile(z).flatMap(t => [...stellen(t)]));
      await urteile.lade(alle);
      const ziele = alle.filter(urteile.leeren), offen = ziele.filter(s => !s.gepinnt);
      if (ziele.length > offen.length) zahl.gebunden++;
      if (!offen.length) continue;
      zahl.betroffen++; zahl.auszuege += offen.length;
      if (offen.some(s => s.felder.some(f => laenge(s.wert[f]) > LANG))) zahl.betroffenLang++;
      if (!schreiben) continue;
      if (zahl.geschrieben >= max) { zahl.nichtMehrErreicht++; continue; }
      const feld = marke(zeile), stand = zeile.payload[feld];
      for (const z of fassungen(zeile)) leereFassung(z, urteile.leeren);
      // Bedingt auf genau den gelesenen Stand dieser einen Zeile dieses Mandats.
      const query = new URLSearchParams({ id: "eq." + id, user_id: "eq." + userId, slot: "eq." + zeile.slot, generated_at: "eq." + zeile.generated_at,
        [`payload->>${feld}`]: stand == null ? "is.null" : "eq." + stand, select: "id,user_id" });
      const antwort = await storage.tenantRequest("/rest/v1/briefings?" + query, userId, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ payload: zeile.payload }) });
      pruefe(antwort);
      if (!antwort.length) { zahl.konflikte++; continue; }
      if (antwort.length !== 1 || antwort[0].id !== id) throw Error("textauszuege-stand-abweichend");
      zahl.geschrieben++;
      const [danach] = await lese({ id: "eq." + id, select: "id,user_id,slot,generated_at,payload", limit: "1" });
      if (!gleich(danach, zeile) || [...fassungen(danach)].some(z => inhaltsteile(z).some(t => [...stellen(t)].some(s => !s.gepinnt && urteile.leeren(s)))))
        throw Error("textauszuege-gegenprobe-abweichend");
    }
  }
}

// So legt der heutige Abruf einen Eintrag ohne Textfreigabe ab: Inhalt und Auszug sind die Überschrift.
const ITEMFELDER = { content: i => i.title || "", excerpt: i => i.title || "", summary: () => "", text: () => "" };
const itemfelder = item => Object.keys(ITEMFELDER).filter(f => typeof item?.[f] === "string" && normal(item[f]) && normal(item[f]) !== normal(item.title));
async function zwischenspeicher({ schreiben, max }, { request, storage, zahl, gruppe, ...hilfe }) {
  const urteile = adressurteile({ request, ...hilfe });
  const quelle = i => ({ url: i.url || i.originalUrl, source_id: i.sourceId ?? null });
  const ziele = async store => {
    const kandidaten = (store.rawItems || []).filter(i => itemfelder(i).length);
    await urteile.lade(kandidaten.map(quelle).filter(q => q.url));
    return { kandidaten, treffer: kandidaten.filter(i => quelle(i).url && urteile.leeren(quelle(i))) };
  };
  const store = await storage.readStore("main", { fresh: true }), { kandidaten, treffer } = await ziele(store);
  zahl.gelesen += kandidaten.length; zahl.betroffen += treffer.length;
  zahl.betroffenLang += treffer.filter(i => itemfelder(i).some(f => i[f].length > LANG)).length;
  for (const i of treffer) gruppe?.merke(quelle(i));
  if (!schreiben || !treffer.length) return;
  for (const i of treffer.slice(0, max)) for (const f of itemfelder(i)) i[f] = ITEMFELDER[f](i);
  // Ein Schreibvorgang für alle Einträge. Hat ein anderer Lauf den Speicher inzwischen geändert, gewinnt dieser.
  try { await storage.writeStore(store); }
  catch (error) { if (error?.code !== "STORE_WRITE_CONFLICT") throw error; zahl.konflikte += Math.min(max, treffer.length); return; }
  zahl.geschrieben += Math.min(max, treffer.length); zahl.nichtMehrErreicht += Math.max(0, treffer.length - max);
  // Gegenprobe auf die geleerten Einträge. Ein gleichzeitiger Abruf darf neue hinzufügen.
  const erledigt = new Set(treffer.slice(0, max).map(i => i.hash || i.id));
  if ((await storage.readStore("main", { fresh: true })).rawItems.some(i => erledigt.has(i.hash || i.id) && itemfelder(i).length)) throw Error("textauszuege-gegenprobe-abweichend");
}

// Zählt Vorgänge, deren Text einen Auszug wörtlich enthält. Braucht die Auszüge, also VOR dem Bereich `dokumente` ausführen.
async function vorgaenge(_auftrag, { request, zahl, urteil, fundeJe, liste, seiten, inFilter, gruppen }) {
  const je = new Map();
  for await (const seite of seiten(request, "raw_documents", { select: "id,url,canonical_url,source_id,summary,originalUrl:raw->>originalUrl", summary: "neq." })) {
    const funde = await fundeJe(request, seite.map(d => d.id)), docs = new Map(seite.filter(d => urteil(d, funde.get(d.id)) === "leeren").map(d => [d.id, normal(d.summary)]));
    for (const teil of gruppen([...docs.keys()], 50)) {
      const links = liste(await request("/rest/v1/ko_document_links?" + new URLSearchParams({ raw_document_id: inFilter(teil), select: "knowledge_object_id,raw_document_id", limit: "1000" })), "textauszuege-leseantwort");
      if (links.length >= 1000) throw Error("textauszuege-leseantwort");
      for (const l of links) je.set(l.knowledge_object_id, [...(je.get(l.knowledge_object_id) || []), docs.get(l.raw_document_id)]);
    }
  }
  for (const teil of gruppen([...je.keys()], 50)) {
    const kos = liste(await request("/rest/v1/knowledge_objects?" + new URLSearchParams({ id: inFilter(teil), limit: "50",
      select: "id,vorgang_id,ko_version,classification_confidence,display_summary,was_ist_passiert," + Rechte.SELECT })), "textauszuege-leseantwort");
    for (const ko of Rechte.pruefeAntwort(kos)) {
      zahl.gelesen++;
      const felder = [ko.display_summary, ko.was_ist_passiert].map(normal).filter(t => t.length >= 40), auszuege = je.get(ko.id);
      const wortgleich = felder.some(t => auszuege.some(a => a.includes(t)));
      if (!wortgleich && !felder.some(t => auszuege.some(a => a.length >= 80 && t.includes(a.slice(0, 80))))) continue;
      zahl.betroffen++; zahl[wortgleich ? "wortgleich" : "gleicherAnfang"]++;
      if (!Rechte.sperre(ko)) zahl.inAnzeige++;
    }
  }
}

module.exports = { briefings, zwischenspeicher, vorgaenge, leereFassung, stellen };

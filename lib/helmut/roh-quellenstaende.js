"use strict";

// Unveraenderliche oeffentliche Artikelstaende in vorhandenen globalen Storezeilen.
// Kein Upsert, kein Hauptblob, keine eigene Queue und keine Mandatsdaten.
const crypto = require("node:crypto");
const kanonisch = value => Array.isArray(value) ? value.map(kanonisch)
  : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(k => [k, kanonisch(value[k])])) : value;

// Identitaet = INHALT, nicht Fundweg. Dieselbe Meldung kann ueber verschiedene
// Abrufwege gefunden werden (Direktfeed, Google-News-Suchweg, Plan-Slot); dabei
// wechseln `retrievalPathId`, `sourcePriority`, `originalUrl` und der Anzeigename.
// Standen diese Felder im Hash, galt dieselbe Meldung als NEUE Fassung und landete
// im fail-closed Fassungskonflikt (Production 02.12.2026: 171 Analysen/Tag
// blockiert, 1.098 Dokumente mit 2-13 Versionen). Nur inhaltliche Belege bleiben.
const INHALTLICHE_RAW_FELDER = Object.freeze(["helmutDipQuellfelder", "helmutPardokBeleg", "parlamentsdatenHerkunft", "sachsenMedienservice"]);
function inhaltlicherRaw(raw, ordne) {
  if (!raw || typeof raw !== "object") return null;
  const out = {};
  // Alphabetisch (C-Kollation), damit die Serialisierung exakt der SQL-Funktion
  // helmut_quellenfassung_json entspricht, die Objekt-Schluessel sortiert ausgibt.
  for (const key of [...INHALTLICHE_RAW_FELDER].sort()) if (raw[key] != null) out[key] = ordne(raw[key]);
  return Object.keys(out).length ? out : null;
}
// EIN DOKUMENT, EIN STAND (Befund 01.01.2027): Die Datenbank legt verschachtelte Felder in ihrer eigenen
// Reihenfolge ab (jsonb: kürzere Schlüssel zuerst, dann bytweise). Der Stand hing bisher an der Reihenfolge der
// Lieferung. Ein DIP-Dokument, dessen Adresse zuvor ein Ausschuss-Feed gespeichert hatte, wurde deshalb richtig
// archiviert und beim Gegenlesen trotzdem als unbestätigt abgewiesen. Gelesene Zeilen behalten ihren Stand.
const wieGespeichert = value => Array.isArray(value) ? value.map(wieGespeichert)
  : value && typeof value === "object" ? Object.fromEntries(Object.keys(value)
    .sort((a, b) => Buffer.byteLength(a) - Buffer.byteLength(b) || Buffer.compare(Buffer.from(a), Buffer.from(b)))
    .map(k => [k, wieGespeichert(value[k])])) : value;
function bildeStand(row, ordne) {
  return crypto.createHash("sha256").update(JSON.stringify([
    row.id, row.url, row.canonical_url, row.title, row.summary ?? null,
    row.published_at && Number.isFinite(Date.parse(row.published_at)) ? new Date(row.published_at).toISOString() : row.published_at ?? null,
    row.source_name ?? null,
    inhaltlicherRaw(row.raw, ordne)
  ])).digest("hex");
}
const standHash = row => bildeStand(row, wieGespeichert);
// ZWEI HASH-FORMEN, EINE WAHRHEIT (F15, 02.12.2026).
// Seit F9 bildet `standHash` nur noch Inhalt ab. Bestehende Archivzeilen wurden aber mit
// der ALTEN Formel (volles `raw`) gespeichert und behalten ihren Schluessel. Wird nur die
// neue Formel geprueft, scheitert jeder laufende oder wiedervorgelegte Auftrag mit
// `quellenstand-bindung`, obwohl Inhalt und Schluessel unveraendert sind — gemessen:
// 486 Artikel in 18 Minuten. Deshalb wird beim LESEN auch die alte Form akzeptiert;
// geschrieben wird ausschliesslich die neue.
function standHashMitRaw(row) {
  return crypto.createHash("sha256").update(JSON.stringify([
    row.id, row.url, row.canonical_url, row.title, row.summary ?? null,
    row.published_at && Number.isFinite(Date.parse(row.published_at)) ? new Date(row.published_at).toISOString() : row.published_at ?? null,
    row.source_name ?? null,
    // Die Formel VOR F9 hat das volle `raw` ueber `kanonisch(...)` serialisiert
    // (sortierte Schluessel, rekursiv). Ohne diese Normalisierung schlaegt die
    // Altform bei mehreren/nicht sortierten raw-Schluesseln fehl — Production
    // 02.12.2026: 89 Artikel in zwei Minuten trotz F15.
    kanonisch(row.raw ?? null)
  ])).digest("hex");
}
// Belegt nachträglich eine bis zum 01.01.2027 abgewiesene DIP-Fassung: Der geprüfte DIP-Beleg stellt die Reihenfolge der
// Lieferung wieder her. Ergibt sie genau den Stand des Auftrags, ist der archivierte Inhalt unverändert der gelieferte.
function istGelieferteDipFassung(dokument, stand) {
  const quellfelder = require("./dip-quellfelder").lese(dokument);
  return Boolean(quellfelder) && bildeStand({ ...dokument,
    raw: { ...dokument.raw, helmutDipQuellfelder: quellfelder } }, value => value) === stand;
}
function istTransportfehler(error) {
  return /^Supabase storage (?:timed out after |failed \((?:408|429|5\d\d)\):)/.test(error?.message || "")
    || (error?.name === "TypeError" && error.message === "fetch failed");
}
function erzeuge({ request, storeId, pflegeauftrag = false }) {
  if (typeof request !== "function" || !/^[a-zA-Z0-9_-]{1,100}$/.test(storeId || "") || storeId.includes("-p-")) throw Error("quellenstand-konfiguration");
  // Ein Persistenzauftrag belegt kanonische und gelieferte Fassungen. Sein
  // bestätigter identischer Archivschlüssel reicht für beide Verwendungen.
  const bestaetigteSchluessel = pflegeauftrag ? new Set() : null;
  const keyPrefix = id => {
    if (!/^rd-[a-f0-9]{64}$/.test(id || "")) throw Error("quellenstand-kennung");
    return `${storeId}-rohstand-${id.slice(3)}-`;
  };
  const key = (id, hash) => {
    if (!/^[a-f0-9]{64}$/.test(hash || "")) throw Error("quellenstand-kennung");
    return keyPrefix(id) + hash;
  };
  const pruefe = (row, id, hash) => {
    const d = row?.data;
    const dokument = d?.dokument && d.dokument.id === id ? d.dokument : null;
    if (row?.id !== key(id, hash) || d?.version !== 1 || !dokument || d.quellenHash !== hash
      || (standHash(dokument) !== hash && standHashMitRaw(dokument) !== hash))
      throw Error("quellenstand-bindung");
    return dokument;
  };
  const lesen = async (id, hash, { mitArchivzeit = false } = {}) => {
    const select = mitArchivzeit ? "id,data,updated_at" : "id,data";
    const rows = await request(`/rest/v1/helmut_store?id=eq.${key(id, hash)}&select=${select}`);
    if (!Array.isArray(rows) || rows.length > 1) throw Error("quellenstand-leseantwort");
    if (!rows.length) return null;
    const dokument = pruefe(rows[0], id, hash);
    return mitArchivzeit ? { dokument, archiviertAm: rows[0].updated_at ?? null } : dokument;
  };
  // Nur für die Auflösung eines alten Eingangsfehlers. Zur Auswertung wird eine solche Fassung nie gelesen.
  async function leseAbgewieseneDipFassung(id, hash) {
    const rows = await request(`/rest/v1/helmut_store?id=eq.${key(id, hash)}&select=id,data`);
    if (!Array.isArray(rows) || rows.length > 1) throw Error("quellenstand-leseantwort");
    const d = rows[0]?.data, dokument = d?.dokument;
    return rows[0]?.id === key(id, hash) && d.version === 1 && d.quellenHash === hash && dokument?.id === id
      && istGelieferteDipFassung(dokument, hash) ? dokument : null;
  }
  async function leseStapel(bindungen) {
    if (!Array.isArray(bindungen) || bindungen.length > 48) throw Error("quellenstand-lesegrenze");
    if (!bindungen.length) return [];
    const soll = new Map(bindungen.map(b => [key(b.rohId, b.stand), b]));
    const keys = [...soll.keys()];
    const rows = await request(`/rest/v1/helmut_store?id=in.(${keys.join(",")})&select=id,data`);
    if (!Array.isArray(rows) || rows.length > keys.length || rows.some(r => !soll.has(r?.id))
      || new Set(rows.map(r => r.id)).size !== rows.length) throw Error("quellenstand-leseantwort");
    return rows.map(row => {
      const { rohId, stand } = soll.get(row.id);
      return { rohId, stand, dokument: pruefe(row, rohId, stand) };
    });
  }
  async function leseEindeutigeBundestagFassung(id) {
    const prefix = keyPrefix(id);
    const muster = prefix.replaceAll("_", "\\_");
    const query = new URLSearchParams({ id: `like.${muster}*`,
      "data->dokument->>source_id": "eq.bundestag", select: "id,data", limit: "5" });
    const rows = await request(`/rest/v1/helmut_store?${query}`);
    // Ein voller Ausschnitt kann weitere Originalfassungen verdecken.
    if (!Array.isArray(rows) || rows.length >= 5) throw Error("quellenstand-leseantwort");
    const versionen = new Map();
    for (const row of rows) {
      const dokument = pruefe(row, id, row?.id?.slice(prefix.length));
      if (dokument.source_id !== "bundestag") throw Error("quellenstand-bindung");
      versionen.set(standHash(dokument), dokument);
    }
    return versionen.size === 1 ? versionen.values().next().value : null;
  }
  async function hatAbloesendeBregFassung(suchfund, gebundenerStand) {
    const { bregOriginalFuerErstbindung, loestGespeicherteFassungAb } = require("./quellenstand-bindung");
    const prefix = keyPrefix(suchfund.id);
    const seitenlaenge = 5;
    const query = new URLSearchParams({ id: `like.${prefix.replaceAll("_", "\\_")}*`,
      "data->dokument->>source_id": "eq.bundesregierung",
      "data->dokument->raw->>retrievalPathId": "eq.rp-bundesregierung",
      select: "id,data", order: "id.asc", limit: String(seitenlaenge) });
    const jetztMs = Date.now();
    let letzterSchluessel = prefix;
    for (;;) {
      const rows = await request(`/rest/v1/helmut_store?${query}`);
      if (!Array.isArray(rows) || rows.length > seitenlaenge) throw Error("quellenstand-leseantwort");
      for (const row of rows) {
        const hash = typeof row?.id === "string" && row.id.startsWith(prefix) && row.id.slice(prefix.length);
        if (!/^[a-f0-9]{64}$/.test(hash) || row.id <= letzterSchluessel) throw Error("quellenstand-leseantwort");
        letzterSchluessel = row.id;
        let dokument;
        try { dokument = pruefe(row, suchfund.id, hash); }
        catch { continue; } // Ohne exakten Archivnachweis bleibt der Altauftrag relevant.
        if (bregOriginalFuerErstbindung(dokument, suchfund, jetztMs)
          && loestGespeicherteFassungAb(dokument, gebundenerStand)) return true;
      }
      if (rows.length < seitenlaenge) return false;
      query.set("and", `(id.gt.${letzterSchluessel})`);
    }
  }
  return { lesen, leseStapel, leseAbgewieseneDipFassung, leseEindeutigeBundestagFassung, hatAbloesendeBregFassung, async sichern(row) {
    const hash = standHash(row), id = key(row.id, hash);
    // JSON-Escaping kann einen zulaessigen 1-MiB-Originaltext bis zu sechsmal
    // vergroessern. Das Originallimit bleibt 1 MiB, die endliche Ablagehulle 8 MiB.
    if (Buffer.byteLength(String(row.summary || "")) > 1024 * 1024
      || Buffer.byteLength(JSON.stringify(row)) > 8 * 1024 * 1024) throw Error("quellenstand-zu-gross");
    if (bestaetigteSchluessel?.has(id)) return hash;
    if (await lesen(row.id, hash)) {
      bestaetigteSchluessel?.add(id);
      return hash;
    }
    // DIE SCHREIBANTWORT IST DER ERSTE BELEG (F16, 04.12.2026).
    // PostgREST gibt mit `return=representation` genau die eingefuegte Zeile zurueck.
    // Diese Zeile wird mit derselben Pruefung bestaetigt wie beim Archivlesen. Der
    // bisher alleinige Gegenlesevorgang sah die eigene Zeile in Production nicht:
    // 04.12.2026 wurden 174 Artikel mit `quellenstand-nicht-bestaetigt` gesperrt,
    // obwohl 628 von 634 Zeilen nachweislich im Store lagen. Das Gegenlesen bleibt
    // Rueckfall fuer Server ohne Antwortkoerper; fehlt auch die Antwort, bleibt der
    // Befund unveraendert fail-closed. Geschrieben wird weiterhin nur die neue Form.
    let schreibfehler, antwort;
    try { antwort = await request("/rest/v1/helmut_store?select=id,data", { method: "POST", headers: { Prefer: "return=representation" },
      body: JSON.stringify({ id, data: { version: 1, quellenHash: hash, dokument: row } }) }); }
    catch (error) { schreibfehler = error; }
    let quittiert = null;
    if (Array.isArray(antwort) && antwort.length === 1) {
      try { quittiert = pruefe(antwort[0], row.id, hash); } catch { quittiert = null; }
    }
    if (!quittiert && !await lesen(row.id, hash)) {
      if (istTransportfehler(schreibfehler)) throw schreibfehler;
      throw Error("quellenstand-nicht-bestaetigt");
    }
    bestaetigteSchluessel?.add(id);
    return hash;
  } };
}
function normiereGebunden(item, staende) {
  const normal = require("./dedup").toRawDocumentRow(item);
  if (!staende || !Object.hasOwn(staende, item?.id)) return normal;
  // ZWEI HASH-FORMEN WIE BEIM ARCHIVLESEN (F15b/F15c, 02.12.2026): Auftraege, die
  // VOR F9 erzeugt wurden, tragen den damaligen Stand (volles raw, kanonisch).
  // Wird hier nur die neue Inhaltsformel geprueft, scheitert jeder solche Auftrag
  // mit `quellenstand-eingabe-abweichend`, obwohl der Artikel unveraendert ist.
  if (!normal || normal.id !== item.id
    || (standHash(item) !== staende[item.id] && standHashMitRaw(item) !== staende[item.id])
    || (item.content_hash != null && item.content_hash !== normal.content_hash)) throw Error("quellenstand-eingabe-abweichend");
  // Aeltere Rohzeilen haben trotz gueltiger kanonischer Kennung keinen
  // content_hash. Der Dedupschritt wuerde diese Quellen vor der Restpruefung
  // vollstaendig entfernen. Nur den bereits durch die Kennung bestaetigten,
  // abgeleiteten Dedupwert ergaenzen; gebundene Texte/Metadaten nie normalisieren.
  return { ...structuredClone(item), content_hash: normal.content_hash };
}
module.exports = { INHALTLICHE_RAW_FELDER, standHash, standHashMitRaw, erzeuge, normiereGebunden, istTransportfehler };

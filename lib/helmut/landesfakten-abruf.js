"use strict";

const op03 = require("./op03-runtime");
const { localBase } = require("./op03-supabase-auth");
const kalender = require("./berlin-sitzungskalender");
const hauptausschuss = require("./berlin-hauptausschuss-verlauf");
const fristen = require("./brandenburg-landtag-vorgangsfrist");
const beschluesse = require("./brandenburg-landtag-beschlussstand");
const havel = require("./brandenburg-havel-amtsblatt");
const pardok = require("./berlin-pardok-api");
const wp8 = require("./brandenburg-wp8-serienstand");
const abstimmungen = require("./bundestag-abstimmungslisten");
const niDrucksachen = require("./quellen-niedersachsen-drucksache");
const { robots, htmlOhneVorbehalt } = require("./quellen-bundestag-termine");

const ABRUFMETHODE = "landesfakten";
const SERIENMETHODE = "landesfakten-serie";
const FAKTEN_PARSER = "landesfakten";
const AGENDA_URL = "https://www.landtag.brandenburg.de/de/termine/sitzung_des_ausschusses_fuer_wissenschaft_forschung_und_kultur/45272";
const BESCHLUSS_URL = beschluesse.VERZEICHNIS_START_URL + "?skip=12";
const PARDOK_SCHRITTGRENZE = 20;
const PARDOK_KLASSEN = { plenarprotokoll: ["plenum"], drucksache: ["drucksachen", "schriftliche_anfragen"],
  ausschussprotokolle: ["ausschuesse"], vorgang: ["gesetzgebung"] };

function pardokWege() {
  return require("./berlin-pardok-serienstand").QUELLEN.map(q => ({
    ...q, method: "api", land: "berlin", klasse: PARDOK_KLASSEN[q.endpunkt],
    beleg: "https://www.parlament-berlin.de/dokumente/open-data",
    name: "Abgeordnetenhaus Berlin – PARDOK " + q.endpunkt,
    publisherId: "publisher-parlament-berlin.de", packageId: "pkg-berlin-basis", parser: "pardok-api"
  }));
}
const WEGE = Object.freeze([
  ...kalender.QUELLEN.map(q => ({
    id: q.sourceId, url: q.url, land: "berlin", method: "structured_download", klasse: q.art === "plenum" ? "plenum" : "ausschuesse",
    name: q.art === "plenum" ? "Abgeordnetenhaus Berlin – Plenartermine" : "Abgeordnetenhaus Berlin – Ausschusstermine",
    beleg: "https://www.parlament-berlin.de/dokumente/open-data"
  })),
  { id: hauptausschuss.SOURCE_ID, land: "berlin", url: hauptausschuss.URL,
    method: "html", klasse: "ausschuesse", name: hauptausschuss.TITEL, beleg: hauptausschuss.URL },
  { id: beschluesse.SOURCE_ID, land: "brandenburg", url: beschluesse.VERZEICHNIS_START_URL,
    method: "html", klasse: "gesetzgebung", name: "Landtag Brandenburg – Beschlussdaten",
    beleg: "https://www.landtag.brandenburg.de/de/parlament/plenum_und_gesetze/beschlossene_gesetze/25142" },
  { id: havel.SOURCE_ID, land: "brandenburg", url: havel.INDEX_URL, method: "html",
    klasse: "kommunale_beschluesse", name: "Stadt Brandenburg an der Havel – Amtsblatt",
    beleg: havel.INDEX_URL, paket: "regional-brandenburg", regional: true },
  { id: abstimmungen.SOURCE_ID, url: abstimmungen.INDEX_URL, method: "html", klasse: "abstimmungen",
    name: "Deutscher Bundestag – endgültige namentliche Abstimmungen", paket: "bund-basis",
    beleg: "https://www.bundestag.de/services/opendata" }
].map(weg => ({ ...weg, pathId: "rp-" + weg.id, packageId: "pkg-" + (weg.paket || weg.land + "-basis"),
  publisherId: "publisher-" + new URL(weg.url).hostname.replace(/^www\./, "") }))
  .concat(pardokWege(), {
    id: wp8.SOURCE_ID, pathId: "rp-" + wp8.SOURCE_ID, url: wp8.URL, land: "brandenburg",
    method: "structured_download", parser: "pardok-xml", name: "Landtag Brandenburg – Parlamentsdokumentation WP8",
    packageId: "pkg-brandenburg-basis", publisherId: "publisher-" + wp8.HOST
  }).map(Object.freeze));

function serienKennung(id) {
  return WEGE.some(weg => weg.id === id || weg.pathId === id);
}

function katalogQuellen() {
  // PARDOK und WP8 verwenden ihre bestehenden Zeilen aus dem Landesmodul-Seed.
  // Wege ohne Erlaubnis stehen nicht im Katalog (Abbauplan Schritt E). Ihre Leser und Kennungen bleiben für
  // gespeicherte Dokumente und Altaufträge.
  const { quelleGesperrt } = require("./quellenrechte");
  return WEGE.filter(weg => !weg.parser && !quelleGesperrt({ id: weg.id, url: weg.url, crawlMethod: weg.method })).map(weg => ({ id: weg.id, name: weg.name, type: "parliament", evidenceRole: "official_primary",
    url: weg.url, crawlMethod: weg.method, preparedOnly: true, active: false, lastCrawledAt: null,
    priority: 65, maxItems: 1, packageKeys: [weg.paket || weg.land + "-basis"],
    ...(weg.regional ? { regional: true, regionalPaket: weg.paket } : {}),
    landModule: weg.land, coverageClasses: [weg.klasse].flat(),
    rightsReviewRequired: true, sourceVerification: { parser: FAKTEN_PARSER, documentation: weg.beleg } }));
}

function wegAmPfad(path) {
  return WEGE.find(weg => weg.pathId === path?.id && weg.id === path.legacy_source_id
    && weg.publisherId === path.publisher_id && weg.url === path.url && weg.method === path.method
    && path.parser === (weg.parser || FAKTEN_PARSER));
}

function pardokKennung(id) {
  return WEGE.some(weg => weg.method === "api" && (weg.id === id || weg.pathId === id));
}

function serienQuelle(path) {
  const weg = wegAmPfad(path);
  if (!weg) return null;
  return { id: weg.id, name: weg.name, retrievalPathId: weg.pathId, url: weg.url, type: "parliament",
    crawlMethod: SERIENMETHODE, active: true, priority: 65 };
}

function serienPfadFreigegeben(path) {
  return Boolean(wegAmPfad(path) && path.activation_mode === "auto" && ["healthy", "degraded"].includes(path.status)
    && (!Object.hasOwn(path, "rights_review_required") || path.rights_review_required === false));
}

function serienWeg(quelle) {
  if (quelle?.crawlMethod !== SERIENMETHODE || quelle.type !== "parliament" || quelle.rssUrl || quelle.rssUrls?.length)
    return null;
  return WEGE.find(weg => weg.id === quelle.id && weg.url === quelle.url && weg.pathId === quelle.retrievalPathId);
}

function wp8Kennung(id) {
  return id === wp8.SOURCE_ID || id === "rp-" + wp8.SOURCE_ID;
}

function serienProfilGeeignet(id, profil) {
  if (wp8Kennung(id)) {
    const wahlperiode = profil?.wahlperiode ?? profil?.profil_extras?.wahlperiode;
    return require("./landesbelege-produkt").profilLand(profil) === "brandenburg"
      && (wahlperiode == null || /^0*8$/.test(String(wahlperiode)));
  }
  if ([abstimmungen.SOURCE_ID, "rp-" + abstimmungen.SOURCE_ID].includes(id)) {
    const wahlperiode = profil?.wahlperiode ?? profil?.profil_extras?.wahlperiode;
    return require("./config").parliamentTypeOf(profil) === "Bundestag"
      && require("./tenant-context").isActiveMandate(profil) && !require("./profil-zulassung").istAusgeschlossen(profil)
      && (wahlperiode == null || String(wahlperiode) === "21");
  }
  if ([hauptausschuss.SOURCE_ID, "rp-" + hauptausschuss.SOURCE_ID].includes(id))
    return require("./landesbelege-produkt").hatBerlinerHauptausschuss(profil);
  if ([havel.SOURCE_ID, "rp-" + havel.SOURCE_ID].includes(id))
    return require("./quellenarchitektur/regionaler-profilbezug").hatHavelMandatsbezug(profil);
  return true;
}

function ausschussAgenda(value) {
  if (typeof value !== "string") return false;
  let url;
  try { url = new URL(value); } catch { return false; }
  if (!["https://www.landtag.brandenburg.de", "https://landtag.brandenburg.de"].includes(url.origin)
      || value !== url.origin + url.pathname) return false;
  const slug = /^\/de\/termine\/((?:[a-z\d._()-]|%2[89]){1,220})\/\d{1,10}$/i.exec(url.pathname)?.[1];
  return Boolean(slug && /(?:^|_)sitzung_des_ausschusses_fuer_[a-z\d_()-]+$/i.test(decodeURIComponent(slug)));
}

function quellvertrag(source) {
  if (niDrucksachen.quelle(source)) return { host: niDrucksachen.HOST, maxBytes: 128 * 1024,
    parse: (xml, abgerufenAm) => niDrucksachen.parse(xml, abgerufenAm, source) };
  if (source?.crawlMethod !== ABRUFMETHODE || source.type !== "parliament") return null;
  const { id, url } = source;
  if (kalender.QUELLEN.some(q => q.sourceId === id && q.url === url)) return {
    host: "parlament-berlin.de", maxBytes: 1024 * 1024,
    parse: (xml, abgerufenAm) => kalender.kalenderRohdokument({ url, xml, abgerufenAm })
  };
  if (id === hauptausschuss.SOURCE_ID && url === hauptausschuss.URL) return {
    host: hauptausschuss.HOST, maxBytes: hauptausschuss.MAX_HTML_BYTES,
    parse: (html, abgerufenAm) => hauptausschuss.verlaufRohdokument({ url, html, abgerufenAm })
  };
  if (id === fristen.SOURCE_ID && ausschussAgenda(url)) return {
    host: "landtag.brandenburg.de", maxBytes: 256 * 1024,
    parse: (html, abgerufenAm) => fristen.fristRohdokument({ url, html, abgerufenAm })
  };
  if (id === beschluesse.SOURCE_ID && beschluesse.beschlussVerzeichnisUrl(url)) return {
    host: "landtag.brandenburg.de", maxBytes: 1024 * 1024,
    parse: (html, abgerufenAm) => beschluesse.beschlussRohdokument({ url, html, abgerufenAm })
  };
  return null;
}

function originalBytes(antwort, url, maxBytes) {
  const robotsHeader = antwort?.headers?.["x-robots-tag"];
  const tdm = antwort?.headers?.["tdm-reservation"];
  if ((tdm != null && tdm !== "0") || /\b(?:noai|notdm)\b/i.test(robotsHeader || ""))
    throw new Error("landesfakten-nutzungsvorbehalt");
  if (antwort?.status !== 200 || antwort.finalUrl !== url
      || !Buffer.isBuffer(antwort.bytes) || !antwort.bytes.length || antwort.bytes.length > maxBytes)
    throw new Error("landesfakten-original-ungueltig");
  return antwort.bytes;
}

function originalAusAntwort(antwort, url, maxBytes) {
  const bytes = originalBytes(antwort, url, maxBytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new Error("landesfakten-original-ungueltig"); }
}

async function pardokStand(weg, { abholen, pruefeRobots, reserveOriginal, pruefeFrist, abgerufenAm, key }) {
  const seit = new Date(Date.parse(abgerufenAm) - 7 * 86400000).toISOString().slice(0, 10);
  const seiten = [];
  let cursor = "";
  let bisher = 0;
  const beobachtet = new Set([cursor]);
  for (let i = 0; i < 3; i++) {
    const url = pardok.urlFuerMetadaten(weg.url, { seit, limit: PARDOK_SCHRITTGRENZE, cursor });
    pruefeRobots(url);
    if (!await frei(reserveOriginal, pruefeFrist)) return null;
    const text = await abholen(url, 512 * 1024, { extraHeaders: { "X-API-Key": key } });
    let json;
    try { json = JSON.parse(text); } catch { throw Error("berlin-pardok-api-antwortformat"); }
    const metadaten = pardok.leseMetadatenWp20({ url, http: 200, json });
    seiten.push({ url, metadaten });
    bisher += metadaten.dokumente.length;
    cursor = metadaten.cursor;
    if (!cursor || bisher >= metadaten.numFound) return require("./berlin-pardok-serienstand")
      .pardokRohdokument({ url: weg.url, seit, limit: PARDOK_SCHRITTGRENZE, seiten, abgerufenAm });
    if (beobachtet.has(cursor)) throw Error("berlin-pardok-api-cursor-wiederholt");
    beobachtet.add(cursor);
  }
  throw Error("berlin-pardok-api-serienfenster-zu-gross");
}

async function abstimmungsStand(weg, { abholen, pruefeRobots, reserveOriginal, pruefeFrist, abgerufenAm, signal }) {
  // Direkt zur offenen Liste: Die Übersichtsseite auf bundestag.de ist nicht freigegeben. Ändert sich die Liste,
  // scheitert ihre Formatprüfung und die Quelle meldet einen Fehler.
  const url = abstimmungen.LISTEN_URL;
  pruefeRobots(url);
  if (!await frei(reserveOriginal, pruefeFrist)) return null;
  const html = htmlOhneVorbehalt(await abholen(url, 512 * 1024));
  const { originale: liste } = abstimmungen.originaleAusListe({ url, html, abgerufenAm });
  const originale = [];
  for (const beleg of liste) {
    pruefeRobots(beleg.url);
    if (!await frei(reserveOriginal, pruefeFrist)) return null;
    const bytes = await abholen(beleg.url, 512 * 1024, { alsPdf: true });
    originale.push({ url: beleg.url, bytes });
  }
  return abstimmungen.abstimmungsRohdokument({ url, html, abgerufenAm, originale, signal });
}

async function frei(reserveOriginal, pruefeFrist) {
  const quote = await reserveOriginal();
  pruefeFrist();
  return quote?.geprueft === true && quote.erlaubt === true;
}

async function serienAufnahme(source, { katalog, profiles, env, fetchUrl, reserveOriginal, persist,
  now, deadlineMs, abbruchSignal } = {}) {
  const weg = serienWeg(source);
  const versuch = require("./quellenarchitektur/source-mode");
  const paths = katalog?.retrievalPaths?.filter(p => p.id === weg?.pathId);
  const path = paths?.length === 1 && paths[0];
  // Das DB-Modell speichert den bestätigten Faktenparser zusammen mit der
  // Betreiberaktivierung. Reichere Katalogantworten können Rechte sperren.
  // Der konkrete Herausgeberbeleg und die Faktenbeschränkung bleiben codegebunden.
  if (!weg || versuch.sourceMode(env) !== "on"
      || (weg.land && !versuch.wirksameLandesmodule({ profiles, env }).wirksam.has(weg.land))
      || !serienPfadFreigegeben(path)
      || !profiles?.some(p => serienProfilGeeignet(weg.id, p))
      || !katalog.packages?.some(p => p.id === weg.packageId && p.status === "active")
      || !katalog.packagePaths?.some(p => p.package_id === weg.packageId && p.retrieval_path_id === weg.pathId))
    return { ok: false, zurueckgestellt: true, grund: "landesfakten-katalog-oder-mandat-nicht-freigegeben" };
  const istHavel = weg.id === havel.SOURCE_ID;
  const istPardok = weg.method === "api";
  const istAbstimmung = weg.id === abstimmungen.SOURCE_ID;
  const key = istPardok ? env?.HELMUT_PARDOK_API_KEY : null;
  if (istPardok && (typeof key !== "string" || !/^[\x21-\x7e]{1,512}$/.test(key)))
    return { ok: false, zurueckgestellt: true, grund: "berlin-pardok-api-schluessel-fehlt" };
  const { host: allowedHost, maxBytes, parse } = istPardok ? { host: pardok.HOST }
    : istAbstimmung ? { host: "bundestag.de" }
    : istHavel
    ? { host: new URL(weg.url).hostname.replace(/^www\./, ""), maxBytes: havel.MAX_INDEX_BYTES }
    : wp8Kennung(weg.id) ? { host: wp8.HOST, maxBytes: wp8.MAX_XML_BYTES,
      parse: (xml, abgerufenAm) => wp8.serienRohdokument({ url: wp8.URL, xml, abgerufenAm }) }
    : quellvertrag({ ...source, crawlMethod: ABRUFMETHODE });
  const pruefeFrist = () => {
    abbruchSignal?.throwIfAborted();
    if (!Number.isFinite(deadlineMs) || now() >= deadlineMs) throw new Error("landesfakten-zeitbudget");
  };
  const abholen = async (url, maxBytes, { alsPdf, extraHeaders } = {}) => {
    pruefeFrist();
    const antwort = await fetchUrl(url, 0, {
      allowedHost, binary: true, maxBytes, now, deadlineMs, abbruchSignal, bundestagFakten: true,
      ...(extraHeaders ? { extraHeaders } : {})
    });
    pruefeFrist();
    return alsPdf ? originalBytes(antwort, url, maxBytes) : originalAusAntwort(antwort, url, maxBytes);
  };
  const robotsUrl = new URL("/robots.txt", weg.url).href;
  const regeln = await abholen(robotsUrl, 64 * 1024);
  const pruefeRobots = robots(Buffer.from(regeln));
  pruefeRobots(weg.url);
  const vertagt = { ok: false, zurueckgestellt: true, grund: "landesfakten-originalquote-nicht-freigegeben" };
  let row;
  if (istAbstimmung) {
    row = await abstimmungsStand(weg, { abholen, pruefeRobots, reserveOriginal, pruefeFrist,
      abgerufenAm: new Date(now()).toISOString(), signal: abbruchSignal });
    if (!row) return vertagt;
  } else if (istPardok) {
    row = await pardokStand(weg, { abholen, pruefeRobots, reserveOriginal, pruefeFrist, key,
      abgerufenAm: new Date(now()).toISOString() });
    if (!row) return vertagt;
  } else {
    if (!await frei(reserveOriginal, pruefeFrist)) return vertagt;
    const original = await abholen(weg.url, maxBytes);
    const bereinigt = weg.method === "html" ? htmlOhneVorbehalt(original) : original;
    const abgerufenAm = new Date(now()).toISOString();
    if (istHavel) {
      const ausgabe = havel.neuesteAusgabe({ url: weg.url, html: bereinigt, abgerufenAm });
      pruefeRobots(ausgabe.originalUrl);
      if (!await frei(reserveOriginal, pruefeFrist)) return vertagt;
      const bytes = await abholen(ausgabe.originalUrl, havel.MAX_PDF_BYTES, { alsPdf: true });
      row = await havel.amtsblattRohdokument({ ausgabe, url: ausgabe.originalUrl, bytes, abgerufenAm, signal: abbruchSignal });
    } else {
      row = parse(bereinigt, abgerufenAm);
    }
  }
  pruefeFrist();
  const ergebnis = await persist([{ ...row, retrievalPathId: weg.pathId }]);
  if (ergebnis?.ok !== true || ergebnis.fundstellenBestaetigt !== true
      || ergebnis.bestaetigteIds?.length !== 1 || ergebnis.bestaetigteIds[0] !== row.id)
    throw new Error("landesfakten-speicher-nicht-bestaetigt");
  return { ok: true, abrufErgebnis: { art: "faktenstand", rohId: row.id, belegHash: row.content_hash } };
}

async function abrufen(source, { fetchUrl, now = Date.now, env = process.env, landesfaktenLokal, abbruchSignal } = {}) {
  if (landesfaktenLokal !== true || !op03.localConfigured(env) || process.env.NODE_ENV === "production"
      || process.env.VERCEL || process.env.VERCEL_ENV || process.env.HELMUT_LOKALER_SCHUTZ !== "aktiv"
      || process.env.HELMUT_SOURCE_MODE !== "off") throw new Error("landesfakten-nur-op03-lokal");
  if (process.env.SUPABASE_URL) localBase(process.env.SUPABASE_URL);
  const vertrag = quellvertrag(source);
  if (!vertrag || typeof fetchUrl !== "function") throw new Error("landesfakten-quellweg-ungueltig");
  const { host: allowedHost, maxBytes, parse } = vertrag;
  abbruchSignal?.throwIfAborted();
  // Der geschützte Prüfstand verarbeitet erfasste Originalantworten. Dieser
  // Weg besitzt weder einen eigenen Netztransport noch einen Serienauftrag.
  const antwort = await fetchUrl(source.url, 0, { allowedHost, binary: true, maxBytes, abbruchSignal });
  abbruchSignal?.throwIfAborted();
  const original = originalAusAntwort(antwort, source.url, maxBytes);
  // Das Original bleibt im Parser. Nur dessen geprüfte Rohzeile geht in die
  // bestehende relationale Speicherung und behält ihre genaue Originaladresse.
  const item = parse(original, new Date(now()).toISOString());
  return item == null && source.id === niDrucksachen.ID ? [] : [item];
}

module.exports = { ABRUFMETHODE, SERIENMETHODE, AGENDA_URL, BESCHLUSS_URL, abrufen,
  katalogQuellen, serienKennung, pardokKennung, wp8Kennung, serienQuelle, serienWeg, serienPfadFreigegeben, serienProfilGeeignet, serienAufnahme };
